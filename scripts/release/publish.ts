import { isDeepStrictEqual } from 'node:util'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { version } from '../../package.json'
import { targetName, targets } from './targets'
import { matchesPackageTarball, packageManifest } from './package-tarball'
import {
  bootstrapSteps,
  publishOptions,
  requireTrustedPublishingNpm,
} from './publish-options'

type RegistryStatus = 'matches' | 'missing-version' | 'missing-name'

const directory = 'dist/tarballs'

const packages = [
  ...targets.map((target) => `atlas-${targetName(target)}`),
  'atlas',
].map((name) => ({
  name: `@mivernlabs/${name}`,
  file: `mivernlabs-${name}-${version}.tgz`,
}))

const options = publishOptions(Bun.argv.slice(2))
const tarballs = packages.map(({ file }) => file)

if (!isDeepStrictEqual(readdirSync(directory).sort(), [...tarballs].sort()))
  throw new Error('Expected all nine Atlas npm tarballs.')

if (options.npmjs && options.mode === 'publish')
  requireTrustedPublishingNpm(run(['npm', '--version']).trim())

const temporary = mkdtempSync(join(tmpdir(), 'atlas-publish-'))

// The scoped setting wins over --registry, so pass it on every call to override any .npmrc.
const registryOptions = [
  `--@mivernlabs:registry=${options.registry}`,
  // An empty cache makes npm fetch the registry tarball even if it has seen that integrity before.
  '--prefer-online',
  '--cache',
  join(temporary, 'cache'),
]

// Scoped packages on npmjs are private unless the first publish says otherwise.
const publishFlags = options.npmjs ? ['--access', 'public'] : []

try {
  const pending: string[] = []
  const missingNames: string[] = []

  for (const { name, file } of packages) {
    const status = await registryStatus(join(directory, file), name)

    if (status === 'matches') continue

    pending.push(file)

    if (status === 'missing-name') missingNames.push(name)
  }

  const blockedOnBootstrap =
    options.npmjs && options.mode === 'publish' && missingNames.length > 0

  if (blockedOnBootstrap) throw new Error(bootstrapSteps(missingNames))

  if (options.mode === 'check') {
    console.log(
      `Checked ${options.registry}. ${pending.length} of ${packages.length} packages are not published yet, and none differs from the draft release.`,
    )
  } else {
    for (const tarball of pending) {
      run([
        'npm',
        'publish',
        join(directory, tarball),
        ...registryOptions,
        ...publishFlags,
      ])
    }
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}

async function registryStatus(
  tarball: string,
  name: string,
): Promise<RegistryStatus> {
  const spec = `${name}@${version}`
  const expected = packageManifest(tarball)

  if (expected.name !== name || expected.version !== version)
    throw new Error(`Expected ${spec} in ${tarball}.`)

  const lookup = view(spec, ['version', 'dist.integrity'])

  if (lookup.missing) {
    // npm reports E404 both for an unknown name and for an unknown version of a known name.
    const known = !view(name, ['name']).missing

    console.log(
      known
        ? `${spec} is absent from the registry.`
        : `${name} does not exist on the registry.`,
    )

    return known ? 'missing-version' : 'missing-name'
  }

  const parsed = lookup.output ? JSON.parse(lookup.output) : undefined

  // npm 12 wraps the result in an array with one entry per matching version.
  // npm prints a bare version string when the registry only supplies the version.
  const metadata =
    Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed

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

  // npm 12 keys the result by package name. Earlier versions print an array.
  const entry = Array.isArray(packed) ? packed[0] : packed?.[name]
  const filename: unknown = entry?.filename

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

  return 'matches'
}

function view(
  spec: string,
  fields: readonly string[],
): { readonly missing: boolean; readonly output: string } {
  const lookup = Bun.spawnSync([
    'npm',
    'view',
    spec,
    ...fields,
    '--json',
    ...registryOptions,
  ])

  const output = lookup.stdout.toString()

  if (lookup.success) return { missing: false, output }

  if (output && JSON.parse(output)?.error?.code === 'E404')
    return { missing: true, output }

  throw new Error(`Could not check ${spec}. ${lookup.stderr.toString()}`)
}

function run(args: string[]): string {
  const result = Bun.spawnSync(args, { stderr: 'inherit' })

  if (!result.success)
    throw new Error(`${args[0]} failed (${result.exitCode}).`)

  return result.stdout.toString()
}
