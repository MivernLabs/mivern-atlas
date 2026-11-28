import { isDeepStrictEqual } from 'node:util'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { version } from '../../package.json'
import { binaryName, targetName, targets } from './targets'
import {
  binarySha256,
  matchesPlatformBinary,
  packageManifest,
  tarEntry,
} from './package-tarball'

const directory = 'dist/tarballs'

const packages = [
  ...targets.map((target) => ({
    name: `atlas-${targetName(target)}`,
    binary: binaryName(target),
  })),
  { name: 'atlas', binary: undefined },
].map(({ name, binary }) => ({
  name: `@mivernlabs/${name}`,
  binary,
  file: `mivernlabs-${name}-${version}.tgz`,
}))

const tarballs = packages.map(({ file }) => file)

if (!isDeepStrictEqual(readdirSync(directory).sort(), [...tarballs].sort()))
  throw new Error('Expected all nine Atlas npm tarballs.')

const temporary = mkdtempSync(join(tmpdir(), 'atlas-publish-'))

try {
  const pending: string[] = []

  for (const { name, binary, file } of packages) {
    if (await needsPublish(join(directory, file), name, binary))
      pending.push(file)
  }

  for (const tarball of pending) {
    run(['npm', 'publish', join(directory, tarball)])
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}

async function needsPublish(
  tarball: string,
  name: string,
  binary: string | undefined,
): Promise<boolean> {
  const spec = `${name}@${version}`
  const expected = packageManifest(tarball)

  if (expected.name !== name || expected.version !== version)
    throw new Error(`Expected ${spec} in ${tarball}.`)

  const draftHash =
    binary === undefined ? undefined : await binarySha256(tarball, binary)

  if (draftHash !== expected.atlasBinarySha256)
    throw new Error(`${tarball} has an incorrect atlasBinarySha256.`)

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
    (binary !== undefined && draftHash !== undefined
      ? await matchesPlatformBinary(published, binary, draftHash)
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

function run(args: string[]): string {
  const result = Bun.spawnSync(args, { stderr: 'inherit' })

  if (!result.success)
    throw new Error(`${args[0]} failed (${result.exitCode}).`)

  return result.stdout.toString()
}
