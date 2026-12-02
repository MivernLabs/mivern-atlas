import { rmSync } from 'node:fs'

export function cleanInstallFolder(temporary, windows, remove = rmSync) {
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
      `Could not remove temporary npm install folder ${temporary} (${error.message}).\n`,
    )
  }
}
