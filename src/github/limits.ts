// Bound the downloaded archive or Git pack and the expanded catalog Atlas reads.
export const maxArchiveBytes = 64 * 1024 * 1024
export const maxFileBytes = 1024 * 1024
export const maxDirectoryEntries = 1000

export function archiveTooLarge(context: string): string {
  return `Could not ${context}. The GitHub response exceeds ${maxArchiveBytes / 1024 / 1024} MiB.`
}
