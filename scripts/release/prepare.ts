import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256File } from './checksum'
import { generatePackages } from './packages'
import { binaryName, targets } from './targets'

const binaries = 'dist/release'
const sums = []

for (const target of targets) {
  const name = binaryName(target)
  const hash = await sha256File(join(binaries, name))

  sums.push(`${hash}  ${name}`)
}

writeFileSync(join(binaries, 'SHA256SUMS'), sums.join('\n') + '\n')
await generatePackages(binaries, targets, 'dist/npm')
