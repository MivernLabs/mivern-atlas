import { isDeepStrictEqual } from 'node:util'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { version } from '../../../package.json'
import { matchesPackageTarball, packageManifest } from '../package-tarball'
import { targetName, targets } from '../targets'
import { verifyDraftTarballs } from './manifest'
import {
  bootstrapSteps,
  requireTrustedPublishingNpm,
  type PublishOptions,
} from './options'

type RegistryStatus = 'matches' | 'missing-version' | 'missing-name'

type RegistryContext = {
  // npm pack writes registry tarballs here, apart from the verified copies.
  readonly packed: string
  readonly options: readonly string[]
}

type PublishEnvironment = {
  // True when the job can request a GitHub OIDC token for trusted publishing.
  readonly trustedPublishing: boolean
}

const directory = 'dist/tarballs'
const launcher = '@mivernlabs/atlas'

// Platform packages come first, so the launcher never lists a missing version.
const packages = [
  ...targets.map((target) => `atlas-${targetName(target)}`),
  'atlas',
].map((name) => ({
  name: `@mivernlabs/${name}`,
  file: `mivernlabs-${name}-${version}.tgz`,
}))

export async function publishRelease(
  options: PublishOptions,
  environment: PublishEnvironment,
): Promise<void> {
  const tarballs = packages.map(({ file }) => file)

  if (!isDeepStrictEqual(readdirSync(directory).sort(), [...tarballs].sort()))
    throw new Error('Expected all nine Atlas npm tarballs.')

  // npm publish can wait minutes for 2FA. The script publishes private copies
  // that it checks after copying, so a tarball replaced in dist/tarballs
  // during that wait never reaches a registry.
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-publish-'))

  const verified = join(temporary, 'verified')
  const packed = join(temporary, 'registry')

  const registry: RegistryContext = {
    packed,
    // The scoped setting wins over --registry, so pass it on every call to override any .npmrc.
    options: [
      `--@mivernlabs:registry=${options.registry}`,
      // An empty cache makes npm fetch the registry tarball even if it has seen that integrity before.
      '--prefer-online',
      '--cache',
      join(temporary, 'cache'),
    ],
  }

  try {
    chmodSync(temporary, 0o700)
    mkdirSync(verified, { mode: 0o700 })
    mkdirSync(packed, { mode: 0o700 })

    for (const file of tarballs)
      copyFileSync(join(directory, file), join(verified, file))

    await verifyDraftTarballs(verified, tarballs, options.manifest)

    // A local npm login session publishes with any npm version.
    const needsTrustedPublishingNpm =
      options.npmjs &&
      options.mode === 'publish' &&
      environment.trustedPublishing

    if (needsTrustedPublishingNpm)
      requireTrustedPublishingNpm(run(['npm', '--version']).trim())

    const checked = []

    for (const { name, file } of packages) {
      const status = await registryStatus(registry, join(verified, file), name)
      checked.push({ name, file, status })
    }

    const pending = checked.filter(({ status }) => status !== 'matches')

    if (options.mode === 'check') {
      console.log(
        `Checked ${options.registry}. ${pending.length} of ${packages.length} packages are not published yet, and none differs from the draft release.`,
      )

      return
    }

    const missingNames = pending
      .filter(({ status }) => status === 'missing-name')
      .map(({ name }) => name)

    if (options.npmjs && options.mode === 'publish' && missingNames.length > 0)
      throw new Error(bootstrapSteps(missingNames))

    // --create publishes only new package names, and the release job publishes
    // the other versions through trusted publishing when it reruns. A new
    // launcher lists every platform version, so --create then also publishes
    // the platform versions that existing packages lack, before the launcher.
    const creatingLauncher = missingNames.includes(launcher)

    const selected =
      options.mode === 'create'
        ? pending.filter(
            ({ status }) => status === 'missing-name' || creatingLauncher,
          )
        : pending

    if (selected.length === 0)
      console.log(`Nothing to publish to ${options.registry}.`)

    // Scoped packages on npmjs are private unless the first publish says otherwise.
    const access = options.npmjs ? ['--access', 'public'] : []

    for (const { file } of selected)
      publish([join(verified, file), ...registry.options, ...access])
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

async function registryStatus(
  registry: RegistryContext,
  tarball: string,
  name: string,
): Promise<RegistryStatus> {
  const spec = `${name}@${version}`
  const expected = packageManifest(tarball)

  if (expected.name !== name || expected.version !== version)
    throw new Error(`Expected ${spec} in ${tarball}.`)

  const lookup = view(registry, spec, ['version', 'dist.integrity'])

  if (lookup.missing) {
    // npm reports E404 both for an unknown name and for an unknown version of a known name.
    const known = !view(registry, name, ['name']).missing

    console.log(
      known
        ? `${spec} is absent from the registry.`
        : `${name} does not exist on the registry.`,
    )

    return known ? 'missing-version' : 'missing-name'
  }

  // npm 12 wraps the result in an array with one entry per matching version.
  // npm prints a bare version string when the registry only supplies the version.
  const parsed = lookup.json

  const metadata =
    Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed

  const registryVersion =
    typeof metadata === 'string' ? metadata : metadata?.version

  if (registryVersion !== version)
    throw new Error(`Unexpected version response for ${spec}.`)

  const packResult = JSON.parse(
    run([
      'npm',
      'pack',
      spec,
      '--json',
      '--ignore-scripts',
      ...registry.options,
      '--pack-destination',
      registry.packed,
    ]),
  )

  // npm 12 keys the result by package name. Earlier versions print an array.
  const entry = Array.isArray(packResult) ? packResult[0] : packResult?.[name]
  const filename: unknown = entry?.filename

  if (typeof filename !== 'string' || filename !== basename(tarball))
    throw new Error(`Unexpected tarball name for ${spec}.`)

  const published = join(registry.packed, filename)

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

type ViewResult =
  | { readonly missing: true }
  | { readonly missing: false; readonly json: unknown }

function view(
  registry: RegistryContext,
  spec: string,
  fields: readonly string[],
): ViewResult {
  const lookup = Bun.spawnSync([
    'npm',
    'view',
    spec,
    ...fields,
    '--json',
    ...registry.options,
  ])

  const output = lookup.stdout.toString()
  const json = parseJson(output)

  if (lookup.success && (output === '' || json !== undefined))
    return { missing: false, json }

  if (!lookup.success && json?.error?.code === 'E404') return { missing: true }

  throw new Error(
    `Could not check ${spec}. ${lookup.stderr.toString()}${output}`.trim(),
  )
}

function parseJson(output: string): { error?: { code?: unknown } } | undefined {
  if (output === '') return undefined

  try {
    return JSON.parse(output)
  } catch {
    return undefined
  }
}

// npm may ask for a one-time password or open a browser to confirm 2FA, so the
// publish call keeps the terminal.
function publish(args: readonly string[]): void {
  const result = Bun.spawnSync(['npm', 'publish', ...args], {
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })

  if (!result.success)
    throw new Error(`npm publish failed (${result.exitCode}).`)
}

function run(args: string[]): string {
  const result = Bun.spawnSync(args, { stderr: 'inherit' })

  if (!result.success)
    throw new Error(`${args[0]} failed (${result.exitCode}).`)

  return result.stdout.toString()
}
