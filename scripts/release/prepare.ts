import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { sha256File } from './checksum'
import { generatePackages } from './packages'
import { applySignedBinaries } from './signed-binaries'
import { binaryName, targets } from './targets'

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { signed: { type: 'string' } },
  strict: true,
  allowPositionals: false,
})

const binaries = 'dist/release'
const sums = []

if (values.signed !== undefined)
  await applySignedBinaries(values.signed, binaries)

for (const target of targets) {
  const name = binaryName(target)
  const hash = await sha256File(join(binaries, name))

  sums.push(`${hash}  ${name}`)
}

writeFileSync(join(binaries, 'SHA256SUMS'), sums.join('\n') + '\n')
generatePackages(binaries, targets, 'dist/npm')
