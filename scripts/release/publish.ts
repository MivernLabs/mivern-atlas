import { isDeepStrictEqual } from 'node:util'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { version } from '../../package.json'
import { targetName, targets } from './targets'
import { matchesPackageTarball, packageManifest } from './package-tarball'

const directory = 'dist/tarballs'

const packages = [
  ...targets.map((target) => `atlas-${targetName(target)}`),
  'atlas',
].map((name) => ({
  name: `@mivernlabs/${name}`,
  file: `mivernlabs-${name}-${version}.tgz`,
}))

const tarballs = packages.map(({ file }) => file)

if (!isDeepStrictEqual(readdirSync(directory).sort(), [...tarballs].sort()))
  throw new Error('Expected all nine Atlas npm tarballs.')

const temporary = mkdtempSync(join(tmpdir(), 'atlas-publish-'))
// An empty cache makes npm fetch the registry tarball even if it has seen that integrity before.
const registryOptions = ['--prefer-online', '--cache', join(temporary, 'cache')]

try {
  const pending: string[] = []

  for (const { name, file } of packages) {
    if (await needsPublish(join(directory, file), name)) pending.push(file)
  }

  for (const tarball of pending) {
    run(['npm', 'publish', join(directory, tarball)])
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}

async function needsPublish(tarball: string, name: string): Promise<boolean> {
  const spec = `${name}@${version}`
  const expected = packageManifest(tarball)

  if (expected.name !== name || expected.version !== version)
    throw new Error(`Expected ${spec} in ${tarball}.`)

  const lookup = Bun.spawnSync([
    'npm',
    'view',
    spec,
    'version',
    'dist.integrity',
    '--json',
    ...registryOptions,
  ])

  const output = lookup.stdout.toString()

  if (!lookup.success) {
    if (output && JSON.parse(output)?.error?.code === 'E404') {
      console.log(`${spec} is absent from the registry.`)

      return true
    }

    throw new Error(`Could not check ${spec}. ${lookup.stderr.toString()}`)
  }

  // npm prints a string when the registry only supplies the version.
  const metadata = output ? JSON.parse(output) : undefined

  const registryVersion =
    typeof metadata === 'string' ? metadata : metadata?.version

  if (registryVersion !== version)
    throw new Error(`Unexpected version response for ${spec}.`)

  const packed = JSON.parse(
    run([
      'npm',
      'pack',
      spec,
      '--json',
      '--ignore-scripts',
      ...registryOptions,
      '--pack-destination',
      temporary,
    ]),
  )

  const filename: unknown = packed?.[0]?.filename

  if (typeof filename !== 'string' || filename !== basename(tarball))
    throw new Error(`Unexpected tarball name for ${spec}.`)

  const published = join(temporary, filename)

  if (
    !(await matchesPackageTarball(
      tarball,
      published,
      metadata?.['dist.integrity'],
    ))
  )
    throw new Error(
      `${spec} differs from the draft release package. No packages were published.`,
    )

  console.log(`${spec} already matches the draft release package.`)

  return false
}

function run(args: string[]): string {
  const result = Bun.spawnSync(args, { stderr: 'inherit' })

  if (!result.success)
    throw new Error(`${args[0]} failed (${result.exitCode}).`)

  return result.stdout.toString()
}
