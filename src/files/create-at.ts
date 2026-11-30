import {
  closeSync,
  fsyncSync,
  type linkSync,
  openSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { fileIdentity } from './file-identity.ts'
import { portablePath } from './paths.ts'
import { errorText } from './error-text.ts'

// Publishes file at path without replacing an entry there. A hard link
// shows the file at path with all its bytes at once. Returns linked when
// path shares the staged file, written when the disk has no hard links and
// Atlas wrote the bytes into a new file, and exists when path was taken.
export function createAt(
  path: string,
  file: string,
  value: string | Uint8Array,
  link: typeof linkSync,
): 'linked' | 'written' | 'exists' {
  try {
    link(file, path)

    return 'linked'
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException

    if (code === 'EEXIST') return 'exists'
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV') throw error
  }

  // A rename would overwrite a concurrent winner. Reserve the final name exclusively.
  let handle: number

  try {
    handle = openSync(path, 'wx')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists'

    throw error
  }

  let identity: string | undefined

  try {
    identity = fileIdentity(path)
    writeFileSync(handle, value)
    fsyncSync(handle)
  } catch (error) {
    // The write failure explains the stop, so a close failure stays quiet.
    try {
      closeSync(handle)
    } catch {
      // Removal below still runs.
    }

    removeUnfinished(path, identity, error)

    throw error
  }

  try {
    closeSync(handle)
  } catch (error) {
    removeUnfinished(path, identity, error)

    throw error
  }

  return 'written'
}

// Removes the file that createAt reserved and could not finish, so a later
// run does not take it for a complete one. A file with another identity
// replaced it after the open and stays. When Atlas cannot show that the file
// is its own, or cannot remove it, the error names the file.
function removeUnfinished(
  path: string,
  identity: string | undefined,
  error: unknown,
): void {
  let failure: unknown

  try {
    if (identity !== undefined) {
      if (fileIdentity(path) === identity) unlinkSync(path)

      return
    }
  } catch (cleanup) {
    failure = cleanup
  }

  throw new Error(
    `${errorText(error)} Atlas left an unfinished ${portablePath(path)}. Delete it, then rerun the command.`,
    {
      cause:
        failure === undefined ? error : new AggregateError([error, failure]),
    },
  )
}
