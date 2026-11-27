import { copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function addHostBinary(directory: string, name: string): string {
  if (process.platform === 'win32') {
    const path = join(directory, `${name}.exe`)
    copyFileSync(process.execPath, path)

    return path
  }

  const path = join(directory, name)
  writeFileSync(path, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

  return path
}
