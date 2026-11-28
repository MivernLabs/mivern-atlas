// Temporary probe for CI on Windows. Removed before review.
import { lstatSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { windowsFileId } from '../src/files/windows-file-id.ts'

for (const folder of [tmpdir(), process.cwd()]) {
  const file = join(folder, `probe-${process.pid}.txt`)
  writeFileSync(file, 'x')
  const found = windowsFileId(file)

  console.log(
    `PROBE ${file}: volume ${found?.volume} id ${found?.id} high64 ${found?.id.slice(16)} ino ${lstatSync(file).ino} bigint ino ${lstatSync(file, { bigint: true }).ino}`,
  )
}
