import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { portablePath } from './paths.ts'
import { fileIdentity } from './file-identity.ts'

// How a staged file reaches its destination. replace renames the new file
// over whatever is there, create links it to a free path and never replaces
// an entry, and remove deletes the destination.
export type StagedChange = 'replace' | 'create' | 'remove'

export type StagedFile = {
  readonly destination: string
  // Writes the bytes that publish puts at the destination. A caller may
  // stage the file first and write it later, once its content is known.
  write(value: string | Uint8Array): void
  // Returns false when create finds an entry at the destination.
  publish(beforePublish?: () => void): boolean
  // Puts back what publish replaced or removed, and removes what it created.
  restore(): void
  // Removes the temporary folder and what is left in it.
  discard(): void
}

// Stages a change to one file in a temporary folder beside it, so a caller
// can stage every file of a publication before it changes any of them. A
// folder that refuses writes then stops the publication before its first
// rename. When the destination exists, the folder also holds a copy of
// previous, the bytes it holds now, which restore renames back. That copy is
// a new file, so a restored file gets a new identity.
export function stageFile(
  destination: string,
  change: StagedChange,
  previous: Uint8Array | undefined,
  link = linkSync,
): StagedFile {
  const folder = dirname(destination)
  mkdirSync(folder, { recursive: true })
  const temporary = mkdtempSync(join(folder, '.atlas-write-'))
  const temporaryIdentity = fileIdentity(temporary)
  const next = join(temporary, 'new')
  const kept = join(temporary, 'previous')
  const mode = lstatSync(destination, { throwIfNoEntry: false })?.mode ?? 0o666
  let nextHandle: number | undefined
  let nextIdentity: string | undefined
  let keptIdentity: string | undefined
  let value: string | Uint8Array | undefined
  let published: string | undefined
  let isPublished = false

  try {
    if (change !== 'remove') {
      nextHandle = openSync(next, 'wx', mode)
      nextIdentity = fileIdentity(next)
    }

    if (previous !== undefined) {
      const handle = openSync(kept, 'wx', mode)

      try {
        keptIdentity = fileIdentity(kept)
        writeFileSync(handle, previous)
      } finally {
        closeSync(handle)
      }
    }
  } catch (error) {
    discard()

    throw error
  }

  function write(bytes: string | Uint8Array) {
    if (nextHandle === undefined)
      throw new Error(`No new file is staged for ${portablePath(destination)}.`)

    const handle = nextHandle
    nextHandle = undefined
    value = bytes

    try {
      writeFileSync(handle, bytes)
    } finally {
      closeSync(handle)
    }
  }

  function publish(beforePublish?: () => void): boolean {
    if (change === 'remove') {
      beforePublish?.()
      rmSync(destination)
    } else {
      if (value === undefined)
        throw new Error(
          `No content is staged for ${portablePath(destination)}.`,
        )

      beforePublish?.()

      if (change === 'replace') renameSync(next, destination)
      else if (!createAt(destination, next, value, link)) return false
    }

    isPublished = true
    published = fileIdentity(destination)

    return true
  }

  function restore() {
    if (!isPublished) return

    // Restore never replaces an entry that publish did not leave there.
    if (fileIdentity(destination) !== published)
      throw new Error(
        `${portablePath(destination)} changed after Atlas wrote it.`,
      )

    if (previous === undefined) unlinkSync(destination)
    else renameSync(kept, destination)

    isPublished = false
  }

  function discard() {
    if (nextHandle !== undefined) {
      closeSync(nextHandle)
      nextHandle = undefined
    }

    if (fileIdentity(temporary) !== temporaryIdentity) return

    for (const [path, identity] of [
      [next, nextIdentity],
      [kept, keptIdentity],
    ] as const) {
      const latest = fileIdentity(path)

      if (latest !== undefined && latest === identity) unlinkSync(path)
    }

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

  return { destination, write, publish, restore, discard }
}

// Publishes file at path without replacing an entry there. A hard link
// shows the file at path with all its bytes at once.
function createAt(
  path: string,
  file: string,
  value: string | Uint8Array,
  link: typeof linkSync,
): boolean {
  try {
    link(file, path)

    return true
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException

    if (code === 'EEXIST') return false
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV') throw error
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
}
