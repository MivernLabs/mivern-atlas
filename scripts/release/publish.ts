import { isDeepStrictEqual } from 'node:util'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { version } from '../../package.json'
import { targetName, targets } from './targets'

const directory = 'dist/tarballs'

const packages = [
  ...targets.map((target) => `atlas-${targetName(target)}`),
  'atlas',
]

const tarballs = packages.map((name) => `mivernlabs-${name}-${version}.tgz`)

if (!isDeepStrictEqual(readdirSync(directory).sort(), [...tarballs].sort()))
  throw new Error('Expected all nine Atlas npm tarballs.')

const temporary = mkdtempSync(join(tmpdir(), 'atlas-publish-'))

try {
  const pending = tarballs.filter((file, index) =>
    needsPublish(join(directory, file), `@mivernlabs/${packages[index]}`),
  )

  for (const tarball of pending) {
    run(['npm', 'publish', join(directory, tarball)])
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}

function needsPublish(tarball: string, name: string): boolean {
  const spec = `${name}@${version}`
  const expected = packageManifest(tarball)

  if (expected.name !== name || expected.version !== version)
    throw new Error(`Expected ${spec} in ${tarball}.`)

  const platform = name !== '@mivernlabs/atlas'

  if (platform && !/^[0-9a-f]{64}$/.test(expected.atlasBinarySha256 ?? ''))
    throw new Error(`${tarball} has no valid atlasBinarySha256.`)

  const lookup = Bun.spawnSync([
    'npm',
    'view',
    spec,
    'version',
    '--json',
    '--prefer-online',
  ])

  const output = lookup.stdout.toString()

  if (!lookup.success) {
    if (output && JSON.parse(output)?.error?.code === 'E404') {
      console.log(`${spec} is absent from the registry.`)

      return true
    }

    throw new Error(`Could not check ${spec}. ${lookup.stderr.toString()}`)
  }

  if (!output || JSON.parse(output) !== version)
    throw new Error(`Unexpected version response for ${spec}.`)

  const packed = JSON.parse(
    run([
      'npm',
      'pack',
      spec,
      '--json',
      '--prefer-online',
      '--pack-destination',
      temporary,
    ]),
  )

  const filename: unknown = packed?.[0]?.filename

  if (typeof filename !== 'string' || filename !== basename(tarball))
    throw new Error(`Unexpected tarball name for ${spec}.`)

  const published = join(temporary, filename)
  const actual = packageManifest(published)

  const matches =
    actual.name === name &&
    actual.version === version &&
    (platform
      ? actual.atlasBinarySha256 === expected.atlasBinarySha256
      : isDeepStrictEqual(actual, expected) &&
        ['atlas.mjs', 'libc.mjs', 'LICENSE'].every(
          (file) => tarEntry(tarball, file) === tarEntry(published, file),
        ))

  if (!matches)
    throw new Error(
      `${spec} differs from the draft release package. No packages were published.`,
    )

  console.log(`${spec} already matches the draft release package.`)

  return false
}

function packageManifest(tarball: string): {
  name?: unknown
  version?: unknown
  atlasBinarySha256?: string
} {
  return JSON.parse(tarEntry(tarball, 'package.json'))
}

function tarEntry(tarball: string, file: string): string {
  return run(['tar', '-xOf', tarball, `package/${file}`])
}

function run(args: string[]): string {
  const result = Bun.spawnSync(args, { stderr: 'inherit' })

  if (!result.success)
    throw new Error(`${args[0]} failed (${result.exitCode}).`)

  return result.stdout.toString()
}
