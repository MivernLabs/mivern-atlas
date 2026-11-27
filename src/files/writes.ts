import { createHash } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  linkSync,
  openSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import {
  portablePath,
  contains,
  inside,
  isUnresolvable,
  pathValue,
  physicalPath,
  type PathValue,
} from './paths.ts'

export function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

export function fileIdentity(path: string): string | undefined {
  const info = stat(path)

  return info
    ? createHash('sha256')
        .update(`${info.dev}:${info.ino}:${info.birthtimeMs}`)
        .digest('hex')
    : undefined
}

export function readBytes(path: string): Buffer | undefined {
  const entry = stat(path)

  if (!entry) return undefined
  if (!entry.isFile())
    throw new Error(`Expected a regular file at ${portablePath(path)}.`)

  return readFileSync(path)
}

export function readOptional(path: string): string | undefined {
  return readBytes(path)?.toString('utf8')
}

export class UnsafeDestination extends Error {}

export function writePath(
  root: string | PathValue,
  path: string,
  user: boolean,
): string {
  if (!user) {
    // Project paths may be spelled from either form of the root, and no link may follow it.
    const base = (
      typeof root === 'string' ? [root] : [root.written, root.resolved]
    ).find((form) => inside(form, path))

    if (base === undefined)
      throw new UnsafeDestination(
        `Project destination ${portablePath(path)} is outside the project.`,
      )

    let current = base

    for (const component of relative(base, path).split(sep)) {
      current = join(current, component)

      if (stat(current)?.isSymbolicLink()) {
        throw new UnsafeDestination(
          `Project destination ${portablePath(path)} uses symlink ${portablePath(current)}. Replace the link before running Atlas.`,
        )
      }
    }

    return path
  }

  let leaf
  let destination: string

  try {
    leaf = stat(path)
    destination = physicalPath(path)
  } catch (error) {
    if (!isUnresolvable(error)) throw error

    const link = leaf?.isSymbolicLink()
      ? ` -> ${portablePath(resolve(dirname(path), readlinkSync(path)))}`
      : ''

    throw new UnsafeDestination(
      `Cannot resolve ${portablePath(path)}${link}. Repair the linked destination before running Atlas.`,
      { cause: error },
    )
  }

  const home = typeof root === 'string' ? pathValue(root) : root

  // Both forms must stay in the home: the spelled path and the place it resolves to.
  if (!contains(home, { written: path, resolved: destination })) {
    throw new UnsafeDestination(
      `Refusing to write ${portablePath(path)} -> ${portablePath(destination)} outside the home. Move the destination inside the home or replace the link.`,
    )
  }

  const entry = stat(destination)

  if (entry?.isFile() && entry.nlink > 1) {
    throw new UnsafeDestination(
      `Refusing to write ${portablePath(path)}${destination === path ? '' : ` -> ${portablePath(destination)}`} because it has multiple hard links. Replace it with a standalone file.`,
    )
  }

  return destination
}

export function replaceFile(
  path: string,
  value: string | Uint8Array,
  beforeRename?: () => void,
): void {
  publishFile(path, value, (file) => {
    beforeRename?.()
    renameSync(file, path)
  })
}

export function createFile(
  path: string,
  value: string | Uint8Array,
  link = linkSync,
): boolean {
  return publishFile(path, value, (file) => {
    try {
      link(file, path)

      return true
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException

      if (code === 'EEXIST') return false
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV')
        throw error
    }

    // A rename would overwrite a concurrent winner. Reserve the final name exclusively.
    let handle: number

    try {
      handle = openSync(path, 'wx')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false

      throw error
    }

    try {
      writeFileSync(handle, value)
      fsyncSync(handle)

      return true
    } finally {
      closeSync(handle)
    }
  })
}

function publishFile<T>(
  path: string,
  value: string | Uint8Array,
  publish: (file: string) => T,
) {
  const directory = dirname(path)
  mkdirSync(directory, { recursive: true })
  const temporary = mkdtempSync(join(directory, '.atlas-write-'))
  const temporaryIdentity = fileIdentity(temporary)
  const file = join(temporary, 'new')
  let identity: string | undefined

  try {
    const mode = stat(path)?.mode ?? 0o666
    const handle = openSync(file, 'wx', mode)

    try {
      identity = fileIdentity(file)
      writeFileSync(handle, value)
    } finally {
      closeSync(handle)
    }

    return publish(file)
  } finally {
    if (fileIdentity(temporary) === temporaryIdentity) {
      const latest = fileIdentity(file)

      if (latest !== undefined && latest === identity) unlinkSync(file)

      try {
        rmdirSync(temporary)
      } catch (error) {
        if (
          !['ENOTEMPTY', 'EEXIST'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        )
          throw error

        throw new Error(
          `Unexpected entries in temporary write directory ${portablePath(temporary)}. Inspect it for manual cleanup.`,
          { cause: error },
        )
      }
    }
  }
}
