import { parseArgs } from 'node:util'

const usage =
  'Usage: bun scripts/release/publish.ts --registry <url> --manifest <RELEASE_ASSET_SHA256SUMS> [--check-only | --create]'

const npmjsRegistry = 'https://registry.npmjs.org/'

// npm added trusted publishing with OIDC in 11.5.1.
const trustedPublishingNpm = '>=11.5.1'

export type PublishMode = 'check' | 'publish' | 'create'

export type PublishOptions = {
  readonly registry: string
  readonly npmjs: boolean
  readonly mode: PublishMode
  readonly manifest: string
}

export function publishOptions(args: readonly string[]): PublishOptions {
  const { values } = parseArgs({
    args: [...args],
    options: {
      registry: { type: 'string' },
      manifest: { type: 'string' },
      'check-only': { type: 'boolean' },
      create: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  })

  if (values.registry === undefined)
    throw new Error(`Pass the registry to publish to. ${usage}`)

  if (values.manifest === undefined)
    throw new Error(
      `Pass the RELEASE_ASSET_SHA256SUMS from the draft-manifest artifact with --manifest. ${usage}`,
    )

  const registry = registryUrl(values.registry)
  const npmjs = registry.href === npmjsRegistry

  if (values['check-only'] && values.create)
    throw new Error(`Pass --check-only or --create, not both. ${usage}`)

  if (values.create && !npmjs)
    throw new Error(
      `--create applies only to ${npmjsRegistry}, where trusted publishing cannot create a package.`,
    )

  let mode: PublishMode = 'publish'

  if (values['check-only']) mode = 'check'
  if (values.create) mode = 'create'

  return { registry: registry.href, npmjs, mode, manifest: values.manifest }
}

function registryUrl(value: string): URL {
  const registry = URL.parse(value)

  if (registry?.protocol !== 'https:' && registry?.protocol !== 'http:')
    throw new Error(`Expected an http or https registry URL. Got "${value}".`)

  return registry
}

export function requireTrustedPublishingNpm(npmVersion: string): void {
  if (Bun.semver.satisfies(npmVersion, trustedPublishingNpm)) return

  throw new Error(
    `Trusted publishing to npmjs needs npm ${trustedPublishingNpm}. Found npm ${npmVersion}.`,
  )
}

export function bootstrapSteps(missing: readonly string[]): string {
  return [
    `npmjs has no package named ${missing.join(', ')}. Trusted publishing cannot create a package, so nothing was published.`,
    'Create the missing packages once from your own machine, then rerun the failed jobs.',
    '1. In a checkout of the tag, download the draft-tarballs artifact of this run into an empty dist/tarballs folder.',
    '2. Run TAG=<tag> GH_REPO=<owner>/<repo> GITHUB_SHA=<commit> bash scripts/release/fetch-draft-manifest.sh <run-id> --tarballs dist/tarballs with the id of this run. It checks the tarballs against the draft-manifest artifact of this run, never against the draft, and writes dist/RELEASE_ASSET_SHA256SUMS.',
    '3. Run npm login, then bun scripts/release/publish.ts --registry https://registry.npmjs.org --manifest dist/RELEASE_ASSET_SHA256SUMS --create.',
    'See "Create the npmjs packages" in contributing/releasing.md.',
  ].join('\n')
}
