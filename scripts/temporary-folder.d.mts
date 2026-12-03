import { type RmOptions } from 'node:fs'

export function removeTemporaryFolder(
  temporary: string,
  windows: boolean,
  remove?: (path: string, options: RmOptions) => void,
): void
