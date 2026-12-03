import { rmSync } from 'node:fs'

const lockCodes = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY'])

// Bun ignores the maxRetries option of rmSync, so the retry runs here.
function pause(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

// Windows can hold a lock on a folder for a moment after a process that ran
// from it exits. Removal retries there, then warns instead of failing.
export function removeTemporaryFolder(temporary, options) {
  const { windows, remove = rmSync, sleep = pause } = options
  const attempts = windows ? 10 : 1

  for (let attempt = 1; ; attempt += 1) {
    try {
      remove(temporary, { recursive: true, force: true })

      return
    } catch (error) {
      if (!windows || !lockCodes.has(error?.code)) throw error

      if (attempt === attempts) {
        process.stderr.write(
          `Could not remove temporary folder ${temporary} (${error.message}).\n`,
        )

        return
      }

      sleep(200)
    }
  }
}
