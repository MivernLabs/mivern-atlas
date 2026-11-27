import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generatePackages } from './packages'
import { binaryName, targets } from './targets'

const binaries = 'dist/release'
const sums = []

for (const target of targets) {
  const name = binaryName(target)
  const hash = createHash('sha256')

  for await (const chunk of Bun.file(join(binaries, name)).stream()) {
    hash.update(chunk)
  }

  sums.push(`${hash.digest('hex')}  ${name}`)
}

writeFileSync(join(binaries, 'SHA256SUMS'), sums.join('\n') + '\n')
generatePackages(binaries, targets)
