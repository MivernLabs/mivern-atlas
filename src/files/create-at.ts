import {
  closeSync,
  fsyncSync,
  type linkSync,
  openSync,
  writeFileSync,
} from 'node:fs'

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

  try {
    writeFileSync(handle, value)
    fsyncSync(handle)

    return 'written'
  } finally {
    closeSync(handle)
  }
}
