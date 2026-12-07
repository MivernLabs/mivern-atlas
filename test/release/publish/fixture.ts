import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { version } from '../../../package.json'
import { targetName, targets } from '../../../scripts/release/targets'
import { shellWord } from '../../../src/files/index.ts'
import { childEnvironment } from '../../support/child-environment.ts'
import { homesSupport } from '../../support/index.ts'
import { startupHome } from '../../support/isolated-home.ts'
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

type PublishTools = { path: string; npm: string }
let publishTools: PublishTools | undefined

function resolvePublishTools(): PublishTools {
  if (publishTools) return publishTools

  // A version-manager shim can use HOME to locate the installed executable.
  // After this lookup, publish children use the installation and a fixture home.
  const node = Bun.spawnSync(['node', '-p', 'process.execPath'], {
    env: childEnvironment(startupHome),
    stdin: 'ignore',
    stderr: 'pipe',
    timeout: 5000,
  })

  const executable = node.stdout.toString().trim()

  if (!node.success || executable === '') {
    const detail = node.stderr.toString().trim()
    const message = 'Publish tests need a working Node.js on PATH.'

    throw new Error(detail === '' ? message : `${message} ${detail}`)
  }

  const path = [dirname(executable), process.env.PATH]
    .filter(Boolean)
    .join(delimiter)

  const npm = Bun.which('npm', { PATH: path })

  if (npm === null) throw new Error('Publish tests need npm on PATH.')

  publishTools = { path, npm }

  return publishTools
}

// An npm that reports a chosen version and passes every other call to the real npm.
export function npmReporting(npmVersion: string): string {
  const realNpm = shellWord(resolvePublishTools().npm)

  if (realNpm === undefined)
    throw new Error('The npm path is not a shell word.')

  const bin = directory('atlas-npm-shim-')
  const shim = join(bin, 'npm')

  writeFileSync(
    shim,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${npmVersion}; exit 0; fi\nexec ${realNpm} "$@"\n`,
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

  const { path } = resolvePublishTools()

  // Spawn asynchronously so this process keeps serving the fake registry.
  const child = Bun.spawn([process.execPath, options.entry, ...options.args], {
    cwd: fixture.root,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: childEnvironment({
      // The host job's own OIDC variable must not decide which checks run.
      ACTIONS_ID_TOKEN_REQUEST_URL: options.oidc
        ? 'http://127.0.0.1:9/oidc'
        : undefined,
      HOME: fixture.root,
      USERPROFILE: fixture.root,
      PATH: options.pathPrefix
        ? `${options.pathPrefix}${delimiter}${path}`
        : path,
      npm_config_userconfig: npmrc,
      npm_config_globalconfig: globalNpmrc,
      npm_config_update_notifier: 'false',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
    }),
  })

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  return { success: exitCode === 0, stdout, stderr }
}
