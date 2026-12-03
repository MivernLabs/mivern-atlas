import { rmSync } from 'node:fs'

// Windows can hold a lock on a folder for a moment after a process that ran
// from it exits. Removal retries there, then warns instead of failing.
export function removeTemporaryFolder(temporary, windows, remove = rmSync) {
  try {
    remove(temporary, {
      recursive: true,
      force: true,
      ...(windows ? { maxRetries: 10, retryDelay: 200 } : {}),
    })
  } catch (error) {
    if (!windows || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error?.code))
      throw error

    process.stderr.write(
      `Could not remove temporary folder ${temporary} (${error.message}).\n`,
    )
  }
}
