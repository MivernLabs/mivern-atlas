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
const notices = 'THIRD-PARTY-NOTICES.txt'
const homepage = 'https://github.com/MivernLabs/mivern-atlas'

const metadata = {
  version,
  license: 'MIT',
  repository: { type: 'git', url: `git+${homepage}.git` },
  homepage,
}

export function generatePackages(
  binaries: string,
  selected: readonly ReleaseTarget[],
  output: string,
): void {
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
      files: [binary, 'LICENSE', notices],
    })
  }

  const main = join(output, 'atlas')
  const launcher = 'atlas.mjs'
  const launcherFiles = [launcher, 'libc.mjs']
  mkdirSync(main, { recursive: true })
  for (const file of launcherFiles)
    copyFileSync(join(import.meta.dir, file), join(main, file))
  chmodSync(join(main, launcher), 0o755)
  copyFileSync(join(import.meta.dir, 'npm-readme.md'), join(main, 'README.md'))

  writeManifest(main, {
    name: packageName,
    bin: { atlas: launcher, 'mivern-atlas': launcher },
    engines: { node: '>=22' },
    files: [...launcherFiles, 'README.md', 'LICENSE', notices],
    optionalDependencies: Object.fromEntries(
      targets.map((target) => [
        `${packageName}-${targetName(target)}`,
        version,
      ]),
    ),
  })
}

function writeManifest(
  directory: string,
  fields: Record<string, unknown>,
): void {
  copyFileSync(
    join(import.meta.dir, '../../LICENSE'),
    join(directory, 'LICENSE'),
  )

  copyFileSync(
    join(import.meta.dir, '../..', notices),
    join(directory, notices),
  )

  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({ ...metadata, ...fields }, null, 2) + '\n',
  )
}
