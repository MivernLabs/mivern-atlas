import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

export function tarMember(name: string, bytes: Buffer, mode: number): Buffer {
  // Write POSIX tar headers so duplicate names and modes work on every test host.
  const header = Buffer.alloc(512)
  const padding = Buffer.alloc((512 - (bytes.length % 512)) % 512)

  header.write(name)
  header.write(mode.toString(8).padStart(7, '0'), 100)
  header.write(bytes.length.toString(8).padStart(11, '0'), 124)
  header.fill(0x20, 148, 156)
  header.write('0', 156)
  header.write('ustar\0' + '00', 257)

  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148)

  return Buffer.concat([header, bytes, padding])
}

// Writes an npm package tarball whose first member is package/package.json.
export function writePackageTarball(
  path: string,
  manifest: Record<string, unknown>,
  members: readonly Buffer[],
): void {
  const json = Buffer.from(JSON.stringify(manifest))

  const archive = Buffer.concat([
    tarMember('package/package.json', json, 0o644),
    ...members,
    Buffer.alloc(1024),
  ])

  writeFileSync(path, gzipSync(archive))
}
