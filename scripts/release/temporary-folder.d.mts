import { type RmOptions } from 'node:fs'

export function removeTemporaryFolder(
  temporary: string,
  options: {
    windows: boolean
    remove?: (path: string, options: RmOptions) => void
    sleep?: (milliseconds: number) => void
  },
): void
