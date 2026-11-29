import { parseArgs } from 'node:util'

const usage =
  'Usage: bun scripts/release/publish.ts --registry <url> [--check-only | --create]'

// npm added trusted publishing with OIDC in 11.5.1.
const trustedPublishingNpm = '>=11.5.1'

export type PublishMode = 'check' | 'publish' | 'create'

export type PublishOptions = {
  readonly registry: string
  readonly npmjs: boolean
  readonly mode: PublishMode
}

export function publishOptions(args: readonly string[]): PublishOptions {
  const { values } = parseArgs({
    args: [...args],
    options: {
      registry: { type: 'string' },
      'check-only': { type: 'boolean' },
      create: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  })

  if (values.registry === undefined)
    throw new Error(`Pass the registry to publish to. ${usage}`)

  const registry = registryUrl(values.registry)
  const npmjs = registry.hostname === 'registry.npmjs.org'

  if (values['check-only'] && values.create)
    throw new Error(`Pass --check-only or --create, not both. ${usage}`)

  if (values.create && !npmjs)
    throw new Error(
      '--create applies only to https://registry.npmjs.org, where trusted publishing cannot create a package.',
    )

  let mode: PublishMode = 'publish'

  if (values['check-only']) mode = 'check'
  if (values.create) mode = 'create'

  return { registry: registry.href, npmjs, mode }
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
    'Create the packages once from your own machine, then rerun the failed jobs.',
    '1. In a checkout of the tag, download the draft-tarballs artifact of this run into an empty dist/tarballs folder.',
    '2. Check the tarballs against RELEASE_ASSET_SHA256SUMS from the draft release.',
    '3. Run npm login, then bun scripts/release/publish.ts --registry https://registry.npmjs.org --create.',
    'See "Create the npmjs packages" in contributing/releasing.md.',
  ].join('\n')
}
