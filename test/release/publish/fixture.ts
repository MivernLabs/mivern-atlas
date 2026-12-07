import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { version } from '../../../package.json'
import { targetName, targets } from '../../../scripts/release/targets'
import { homesSupport } from '../../support/index.ts'
import { tarMember, writePackageTarball } from '../tarball-fixture.ts'

const { directory } = homesSupport

export const publishScript = resolve(
  import.meta.dir,
  '../../../scripts/release/publish.ts',
)

export const npmjsEntry = resolve(import.meta.dir, 'npmjs-entry.ts')

export const names = [
  ...targets.map((target) => `atlas-${targetName(target)}`),
  'atlas',
].map((name) => `@mivernlabs/${name}`)

export const launcher = '@mivernlabs/atlas'
export const darwinArm64 = '@mivernlabs/atlas-darwin-arm64'
export const darwinX64 = '@mivernlabs/atlas-darwin-x64'

export type Fixture = {
  readonly root: string
  readonly manifestPath: string
  readonly tarball: (name: string) => Uint8Array
  readonly packageJson: (name: string) => Record<string, unknown>
}

// Nine draft tarballs and the RELEASE_ASSET_SHA256SUMS that lists them.
export function draftTarballs(): Fixture {
  const root = directory('atlas-publish-')
  const tarballs = join(root, 'dist', 'tarballs')
  const manifestPath = join(root, 'dist', 'RELEASE_ASSET_SHA256SUMS')
  mkdirSync(tarballs, { recursive: true })

  const file = (name: string) =>
    `${name.replace('@', '').replace('/', '-')}-${version}.tgz`

  const packageJson = (name: string) => ({ name, version })
  const lines: string[] = []

  for (const name of names) {
    const path = join(tarballs, file(name))
    const binary = tarMember(`package/${name}`, Buffer.from(name), 0o755)
    writePackageTarball(path, packageJson(name), [binary])

    const hash = new Bun.CryptoHasher('sha256')
      .update(readFileSync(path))
      .digest('hex')

    lines.push(`${hash}  ${file(name)}`)
  }

  writeFileSync(manifestPath, lines.join('\n') + '\n')

  return {
    root,
    manifestPath,
    tarball: (name) => readFileSync(join(tarballs, file(name))),
    packageJson,
  }
}

// An npm that reports a chosen version and passes every other call to the real npm.
export function npmReporting(npmVersion: string): string {
  const realNpm = Bun.which('npm')

  if (realNpm === null) throw new Error('These tests need npm on PATH.')

  const bin = directory('atlas-npm-shim-')
  const shim = join(bin, 'npm')

  writeFileSync(
    shim,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${npmVersion}; exit 0; fi\nexec "${realNpm}" "$@"\n`,
  )

  chmodSync(shim, 0o755)

  return bin
}

type RunOptions = {
  readonly entry: string
  readonly registry: string
  readonly args: readonly string[]
  readonly pathPrefix?: string | undefined
  // Sets the variable GitHub provides to a job that may use trusted publishing.
  readonly oidc?: boolean | undefined
}

// The .npmrc maps the scope to an unreachable registry, so a run that reaches
// the fake registry proves the --@mivernlabs:registry flag wins.
export async function runPublish(fixture: Fixture, options: RunOptions) {
  const npmrc = join(fixture.root, '.npmrc')
  const globalNpmrc = join(fixture.root, 'global.npmrc')
  const { host } = new URL(options.registry)

  writeFileSync(
    npmrc,
    `@mivernlabs:registry=http://127.0.0.1:9/\n//${host}/:_authToken=test-token\n`,
  )

  writeFileSync(globalNpmrc, '')

  const path = options.pathPrefix
    ? `${options.pathPrefix}:${process.env.PATH ?? ''}`
    : process.env.PATH

  // The host job's own OIDC variable must not decide which checks run.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== 'ACTIONS_ID_TOKEN_REQUEST_URL',
    ),
  )

  const oidc = options.oidc
    ? { ACTIONS_ID_TOKEN_REQUEST_URL: 'http://127.0.0.1:9/oidc' }
    : {}

  // Spawn asynchronously so this process keeps serving the fake registry.
  const child = Bun.spawn([process.execPath, options.entry, ...options.args], {
    cwd: fixture.root,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...inherited,
      ...oidc,
      HOME: fixture.root,
      USERPROFILE: fixture.root,
      PATH: path,
      npm_config_userconfig: npmrc,
      npm_config_globalconfig: globalNpmrc,
      npm_config_update_notifier: 'false',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
    },
  })

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  return { success: exitCode === 0, stdout, stderr }
}
