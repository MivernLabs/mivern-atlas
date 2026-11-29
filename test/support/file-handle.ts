import { statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { linuxFileHandle } from '../../src/files/linux-file-handle.ts'

const extFilesystem = 0xef53

// Whether fixtures under tmpdir() sit on an ext filesystem whose kernel gives
// file handles, so Linux identities there hold the handle.
export function linuxHandlesInTmp(): boolean {
  if (process.platform !== 'linux') return false

  const folder = tmpdir()

  return (
    statfsSync(folder).type === extFilesystem &&
    linuxFileHandle(folder).kind === 'found'
  )
}
