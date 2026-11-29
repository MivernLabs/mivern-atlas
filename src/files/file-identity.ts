import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { windowsFileId } from './windows-file-id.ts'

// What tells one entry from another while it exists, as a hash, or
// undefined when nothing is at path. Neither form follows a link at path.
//
// On POSIX it is the device, the inode and the birth time. The birth time
// tells a new entry from a deleted one whose inode the disk reuses.
//
// On Windows it is the volume and the 128-bit file ID. NTFS gives a new file
// the creation time of a file deleted under the same name in the same
// folder a moment before, which Windows calls tunneling. So a file renamed
// to such a name would change its birth time, and with it an identity that
// held one. NTFS file IDs carry a sequence number that changes when the disk
// reuses a record. Identities from earlier versions, which held the birth
// time, match no entry, so Atlas keeps what they name.
export function fileIdentity(path: string): string | undefined {
  if (process.platform === 'win32') {
    const found = windowsFileId(path)

    return found && digest(`windows:${found.volume}:${found.id}`)
  }

  const info = lstatSync(path, { throwIfNoEntry: false })

  return info
    ? digest(`${info.dev}:${info.ino}:${info.birthtimeMs}`)
    : undefined
}

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}
