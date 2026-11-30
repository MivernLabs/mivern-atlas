import { linkSync, lstatSync, readFileSync, readlinkSync } from 'node:fs'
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
import { stageFile } from './staged-file.ts'

export function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

// An entry that a reader expected to be a regular file.
export class NotRegularFile extends Error {}

export function readBytes(path: string): Buffer | undefined {
  const entry = stat(path)

  if (!entry) return undefined
  if (!entry.isFile())
    throw new NotRegularFile(
      `Expected a regular file at ${portablePath(path)}.`,
    )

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
  const staged = stageFile(path, 'replace', undefined)

  try {
    staged.write(value)
    staged.publish(beforeRename)
  } finally {
    staged.discard()
  }
}

export function createFile(
  path: string,
  value: string | Uint8Array,
  link = linkSync,
): boolean {
  const staged = stageFile(path, 'create', undefined, link)

  try {
    staged.write(value)

    return staged.publish()
  } finally {
    staged.discard()
  }
}
