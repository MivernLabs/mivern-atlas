// REST limits the whole archive. Git checks its pack after fetch because the
// 20-second subprocess deadline bounds the transfer. Git sums expanded blobs
// only under the catalog path because Atlas reads only that part of the tree.
export const maxArchiveBytes = 64 * 1024 * 1024
export const maxFileBytes = 1024 * 1024
export const maxDirectoryEntries = 1000

export function archiveTooLarge(context: string): string {
  return `Could not ${context}. The GitHub response exceeds ${maxArchiveBytes / 1024 / 1024} MiB.`
}
