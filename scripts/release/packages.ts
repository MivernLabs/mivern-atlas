import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { version } from '../../package.json'
import {
  binaryName,
  npmOs,
  targetName,
  targets,
  type ReleaseTarget,
} from './targets'

const packageName = '@mivernlabs/atlas'
const homepage = 'https://github.com/MivernLabs/mivern-atlas'

const metadata = {
  version,
  license: 'MIT',
  repository: { type: 'git', url: `git+${homepage}.git` },
  homepage,
  publishConfig: { registry: 'https://npm.pkg.github.com' },
}

export function generatePackages(
  binaries: string,
  selected: readonly ReleaseTarget[],
): string[] {
  const output = 'dist/npm'
  const platformDirectories = []

  for (const target of selected) {
    const name = `atlas-${targetName(target)}`
    const directory = join(output, name)
    const binary = binaryName(target)

    mkdirSync(directory, { recursive: true })
    copyFileSync(join(binaries, binary), join(directory, binary))
    chmodSync(join(directory, binary), 0o755)

    writeManifest(directory, {
      name: `@mivernlabs/${name}`,
      os: [npmOs(target)],
      cpu: [target.cpu],
      libc: target.libc ? [target.libc] : undefined,
      files: [binary],
    })

    platformDirectories.push(directory)
  }

  const main = join(output, 'atlas')
  const launcher = 'atlas.mjs'
  mkdirSync(main, { recursive: true })
  copyFileSync(join(import.meta.dir, launcher), join(main, launcher))
  chmodSync(join(main, launcher), 0o755)

  writeManifest(main, {
    name: packageName,
    bin: { atlas: launcher, 'mivern-atlas': launcher },
    engines: { node: '>=22' },
    files: [launcher],
    optionalDependencies: Object.fromEntries(
      targets.map((target) => [
        `${packageName}-${targetName(target)}`,
        version,
      ]),
    ),
  })

  return [...platformDirectories, main]
}

function writeManifest(
  directory: string,
  fields: Record<string, unknown>,
): void {
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({ ...metadata, ...fields }, null, 2) + '\n',
  )
}
