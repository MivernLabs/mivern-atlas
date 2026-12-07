import {
  chmodSync,
  closeSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { portablePath } from './paths.ts'
import { fileIdentity } from './file-identity.ts'
import { createAt } from './create-at.ts'
import { errorText } from './error-text.ts'
import { retryRename, type RenameOptions } from './rename-retry.ts'
import { temporaryDirectory } from './temporary-directory.ts'
import { withWindowsIoPath } from './windows-io-path.ts'

// This file holds one state machine, whose stage, publish, restore and
// discard steps share their state, so it stays above 300 lines.

// How a staged file reaches its destination. replace renames the new file
// over whatever is there, create links it to a free path and never replaces
// an entry, and remove moves the destination into the temporary folder.
export type StagedChange = 'replace' | 'create' | 'remove'

export type StagedFile = {
  readonly destination: string
  readonly directoryCreated: boolean
  // The identity the destination gets from publish when it renames or links
  // the staged file, which keeps the staged file's identity.
  readonly identity: string | undefined
  // The identity of the entry that publish left at the destination.
  readonly published: string | undefined
  // Writes the bytes that publish puts at the destination, replacing any
  // bytes an earlier call wrote.
  write(
    value: string | Uint8Array,
    options?: { syncForSkillRecovery: boolean },
  ): void
  // Returns false when create finds an entry at the destination.
  publish(beforePublish?: (originalLink?: string) => void): boolean
  // Puts back what publish replaced or removed, and removes what it created.
  // Returns whether it changed the destination.
  restore(): boolean
  // Removes the temporary folder and what is left in it, unless a failed
  // restore left the earlier content there.
  discard(): void
}

// Bun's Windows chmod reaches the C runtime with the path it was given.
// Use an extended path once the terminating NUL would exceed MAX_PATH.
function setMode(path: string, mode: number): void {
  if (path.length < 260) chmodSync(path, mode)
  else withWindowsIoPath(path, (input) => chmodSync(input, mode))
}

// Codes for a disk or system that cannot hard-link a file.
const linkUnsupported = new Set([
  'EPERM',
  'ENOTSUP',
  'EOPNOTSUPP',
  'EXDEV',
  'EMLINK',
  'ENOSYS',
])

// Stages a change to one file in a temporary folder beside it, so a caller
// can stage every file of a publication before it changes any of them. A
// folder that refuses writes then stops the publication before its first
// rename.
//
// For replace, previous holds the destination's bytes, and the folder keeps
// a copy of them. Right before the rename, publish also links the original
// file into the folder, and restore renames it back, so the destination
// keeps its identity, mode and bytes. The copy serves where the disk cannot
// link, and a file restored from it gets a new identity. A crash between the
// link and the rename leaves the destination with a second link in the
// temporary folder.
//
// Windows marks a file without owner write access read-only, and a rename
// cannot replace that file, which POSIX allows in a writable folder. So on
// Windows publish and restore clear the attribute of the file they replace
// right before the rename and set it again after, and a read-only guide
// stays read-only on every platform (#85). Bun deletes a read-only file on
// Windows, so discard needs no such step. A crash between clearing the
// attribute and setting it again leaves that file writable.
export function stageFile(
  destination: string,
  change: StagedChange,
  previous: Uint8Array | undefined,
  {
    link = linkSync,
    platform = process.platform,
    rename = (from, to) => renameSync(from, to),
  }: RenameOptions & { link?: typeof linkSync } = {},
): StagedFile {
  const windows = platform === 'win32'
  const existingMode = lstatSync(destination, { throwIfNoEntry: false })?.mode
  const mode = existingMode ?? 0o666
  const readOnly = windows && (mode & 0o200) === 0
  const directory = dirname(destination)

  const directoryCreated =
    mkdirSync(directory, { recursive: true }) !== undefined

  const temporary = temporaryDirectory(join(directory, '.atlas-write-'))
  const copy = join(temporary, 'previous')
  const original = join(temporary, 'original')
  let temporaryIdentity: string | undefined
  let next: string | undefined
  let nextIdentity: string | undefined
  // Every staged content file with its identity, which discard removes.
  const created: [string, string | undefined][] = []
  let copyIdentity: string | undefined
  let originalIdentity: string | undefined
  let value: string | Uint8Array | undefined
  let published: string | undefined
  let state: 'staged' | 'published' | 'restored' | 'kept' = 'staged'

  try {
    temporaryIdentity = fileIdentity(temporary)

    if (change === 'replace' && previous !== undefined) {
      // The copy has owner write access, and restore sets the
      // destination's mode after it renames the copy back.
      const handle = openSync(copy, 'wx', mode | 0o200)

      try {
        copyIdentity = fileIdentity(copy)
        writeFileSync(handle, previous)
      } finally {
        closeSync(handle)
      }
    }
  } catch (error) {
    try {
      // Without its identity the folder is still empty, so rmdir is safe.
      if (temporaryIdentity === undefined) rmdirSync(temporary)
      else discard()
    } catch {
      // The setup failure explains the stop. A cleanup failure would hide it.
    }

    throw error
  }

  // Each write creates a new staged file with an exclusive open and closes
  // it, so Atlas never reopens a staged file and no handle stays open while
  // a later step moves a folder, which Windows refuses.
  function write(
    bytes: string | Uint8Array,
    { syncForSkillRecovery = false } = {},
  ) {
    if (change === 'remove')
      throw new Error(`No new file is staged for ${portablePath(destination)}.`)

    const file = join(
      temporary,
      created.length === 0 ? 'new' : `new-${created.length + 1}`,
    )

    const handle = openSync(file, 'wx', mode)
    // Discard removes the file even when the write fails.
    const entry: [string, string | undefined] = [file, undefined]
    created.push(entry)

    try {
      entry[1] = fileIdentity(file)
      // Atlas verifies the buffer before staging and trusts a successful write to have written that buffer.
      writeFileSync(handle, bytes)

      // Creation applies the umask. Set the exact mode on POSIX replacements
      // after writing, which can clear set-ID bits.
      if (!windows && change === 'replace' && existingMode !== undefined)
        fchmodSync(handle, existingMode & 0o7777)

      if (syncForSkillRecovery) fsyncSync(handle)
    } finally {
      closeSync(handle)
    }

    next = file
    nextIdentity = entry[1]
    value = bytes
  }

  // Links the destination into the temporary folder and returns its
  // identity, or undefined when the disk cannot link it.
  function keepOriginal(): string | undefined {
    const identity = fileIdentity(destination)

    try {
      link(destination, original)
    } catch (error) {
      if (linkUnsupported.has((error as NodeJS.ErrnoException).code ?? ''))
        return undefined

      throw error
    }

    return identity
  }

  // Sets the read-only attribute of the destination again after a rename
  // that failed once Atlas cleared it. When Windows refuses, the error says
  // so, because the destination keeps its bytes but loses the attribute.
  function putBackReadOnly(error: unknown, expected: string | undefined) {
    if (expected === undefined || fileIdentity(destination) !== expected) return

    try {
      setMode(destination, mode & 0o7777)
    } catch (failure) {
      throw new Error(
        `${errorText(error)} ${portablePath(destination)} is no longer read-only. Set the attribute again if you need it.`,
        { cause: new AggregateError([error, failure]) },
      )
    }
  }

  // Removes the second link that keepOriginal made, after a rename that
  // failed. Windows refuses that while another program holds the file, and
  // a second link left behind makes later writes refuse the file, so the
  // error names it.
  function dropOriginal(error: unknown) {
    try {
      if (fileIdentity(original) === originalIdentity) unlinkSync(original)

      originalIdentity = undefined
    } catch (failure) {
      state = 'kept'

      throw new Error(
        `${errorText(error)} Atlas left ${portablePath(temporary)}, which holds a second link to ${portablePath(destination)}. Delete that folder once no program holds ${portablePath(destination)}.`,
        { cause: new AggregateError([error, failure]) },
      )
    }
  }

  function checkIdentity(
    path: string,
    expected: string | undefined,
    phase: 'publication' | 'restore',
  ): void {
    if (fileIdentity(path) !== expected)
      throw new Error(
        `${portablePath(path)} changed during ${phase}. Rerun the command.`,
      )
  }

  function publish(beforePublish?: (originalLink?: string) => void): boolean {
    if (change === 'remove') {
      let checked = false

      retryRename(
        () => rename(destination, original),
        () => {
          beforePublish?.()

          if (!checked) {
            originalIdentity = fileIdentity(destination)
            checked = true
          }

          checkIdentity(temporary, temporaryIdentity, 'publication')
          checkIdentity(destination, originalIdentity, 'publication')
          checkIdentity(original, undefined, 'publication')

          return true
        },
        { platform },
      )

      state = 'published'

      return true
    }

    if (value === undefined || next === undefined)
      throw new Error(`No content is staged for ${portablePath(destination)}.`)

    if (change === 'replace') {
      const source = next
      const expected = fileIdentity(destination)
      const parent = fileIdentity(directory)
      let linked = false
      let cleared = false

      try {
        retryRename(
          () => {
            if (readOnly && !cleared) {
              setMode(destination, 0o666)
              cleared = true
            }

            rename(source, destination)
          },
          () => {
            beforePublish?.(
              originalIdentity === undefined ? undefined : original,
            )

            checkIdentity(directory, parent, 'publication')
            checkIdentity(temporary, temporaryIdentity, 'publication')
            checkIdentity(source, nextIdentity, 'publication')
            checkIdentity(destination, expected, 'publication')
            checkIdentity(original, originalIdentity, 'publication')

            // Keep the link and the writable attribute across attempts.
            // Windows can refuse to undo either while the file is still busy.
            if (previous !== undefined && !linked) {
              originalIdentity = keepOriginal()
              linked = true
            }

            return true
          },
          { platform },
        )
      } catch (error) {
        undoReplace(error, cleared, expected)
        throw error
      }

      state = 'published'
      published = nextIdentity

      // Every link to the replaced file shares its attribute, so the
      // original gets it back, also for a link outside the folder.
      if (cleared && originalIdentity !== undefined)
        setMode(original, mode & 0o7777)

      return true
    }

    beforePublish?.()
    const created = createAt(destination, next, value, link)

    if (created === 'exists') return false

    state = 'published'

    if (created === 'written') {
      published = fileIdentity(destination)

      return true
    }

    published = nextIdentity
    // The bridge keeps one link, so a crash leaves no second one behind.
    unlinkSync(next)

    return true
  }

  function undoReplace(
    error: unknown,
    cleared: boolean,
    expected: string | undefined,
  ): void {
    let failure = error

    try {
      if (originalIdentity !== undefined) dropOriginal(error)
    } catch (kept) {
      failure = kept
    }

    if (cleared) putBackReadOnly(failure, expected)
    if (failure !== error) throw failure
  }

  // Where restore found the earlier content, for a message that names it.
  function saved() {
    if (change === 'remove' || originalIdentity !== undefined) return original
    if (previous !== undefined) return copy
  }

  function restore(): boolean {
    if (state !== 'published') return false

    let fromCopy = false

    try {
      if (change === 'remove') {
        retryRename(
          () => rename(original, destination),
          () => {
            if (lstatSync(destination, { throwIfNoEntry: false }))
              throw new Error(
                `An entry appeared at ${portablePath(destination)}.`,
              )

            checkIdentity(temporary, temporaryIdentity, 'restore')
            checkIdentity(original, originalIdentity, 'restore')

            return true
          },
          { platform },
        )
      } else {
        // Restore never replaces an entry or bytes that publish did not
        // leave there, such as an edit saved in place.
        const checkPublished = () => {
          const latest = fileIdentity(destination)
          const written = value === undefined ? undefined : Buffer.from(value)

          if (
            latest === undefined ||
            latest !== published ||
            written === undefined ||
            !readFileSync(destination).equals(written)
          )
            throw new Error(
              `${portablePath(destination)} changed after Atlas wrote it.`,
            )
        }

        const source = saved()

        if (source === undefined) {
          checkPublished()
          unlinkSync(destination)
        } else {
          let cleared = false

          try {
            retryRename(
              () => {
                if (readOnly && !cleared) {
                  setMode(destination, 0o666)
                  cleared = true
                }

                rename(source, destination)
              },
              () => {
                checkPublished()
                checkIdentity(temporary, temporaryIdentity, 'restore')

                checkIdentity(
                  source,
                  source === copy ? copyIdentity : originalIdentity,
                  'restore',
                )

                return true
              },
              { platform },
            )
          } catch (error) {
            if (cleared) putBackReadOnly(error, published)

            throw error
          }
        }

        fromCopy = source === copy
      }
    } catch (error) {
      state = 'kept'
      const kept = saved()

      throw new Error(
        kept === undefined
          ? `${errorText(error)} Atlas left it in place.`
          : `${errorText(error)} Its earlier content is in ${portablePath(kept)}.`,
        { cause: error },
      )
    }

    state = 'restored'

    // The copy has owner write access, and on Windows a publish that failed
    // after its rename can leave the original without the read-only
    // attribute, so the destination gets its mode back. Its bytes are
    // already in place when that fails.
    if (fromCopy || (readOnly && change === 'replace')) {
      try {
        setMode(destination, mode & 0o7777)
      } catch (error) {
        throw new Error(
          `Atlas put back ${portablePath(destination)}, but not its mode. ${errorText(error)}`,
          { cause: error },
        )
      }
    }

    return true
  }

  function discard() {
    if (state === 'kept') return
    if (
      temporaryIdentity === undefined ||
      fileIdentity(temporary) !== temporaryIdentity
    )
      return

    const entries: [string | undefined, string | undefined][] = [
      ...created,
      [copy, copyIdentity],
      [original, originalIdentity],
    ]

    for (const [path, identity] of entries) {
      if (path === undefined) continue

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

  return {
    destination,
    directoryCreated,
    get identity() {
      return nextIdentity
    },
    get published() {
      return published
    },
    write,
    publish,
    restore,
    discard,
  }
}
