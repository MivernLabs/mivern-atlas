import { chmod, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

export async function removeTemporary(cwd: string): Promise<void> {
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
}

export async function removeSnapshot(cwd: string): Promise<void> {
  if (process.platform === 'win32') {
    const packDir = join(cwd, 'objects', 'pack')

    const files = await readdir(packDir).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return []

        throw error
      },
    )

    for (const file of files) {
      if (file.endsWith('.pack') || file.endsWith('.idx'))
        await chmod(join(packDir, file), 0o600)
    }
  }

  await removeTemporary(cwd)
}
