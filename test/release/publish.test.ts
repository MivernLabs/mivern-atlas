import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { version } from '../../package.json'
import {
  bootstrapSteps,
  publishOptions,
  requireTrustedPublishingNpm,
} from '../../scripts/release/publish-options'
import { targetName, targets } from '../../scripts/release/targets'
import { homesSupport } from '../support/index.ts'
import { fakeRegistry } from './fake-registry.ts'
import { tarMember, writePackageTarball } from './tarball-fixture.ts'

const { directory, removeFixtures } = homesSupport
const script = resolve(import.meta.dir, '../../scripts/release/publish.ts')

const names = [
  ...targets.map((target) => `atlas-${targetName(target)}`),
  'atlas',
]

const launcher = '@mivernlabs/atlas'
const darwinArm64 = '@mivernlabs/atlas-darwin-arm64'
const darwinX64 = '@mivernlabs/atlas-darwin-x64'

afterEach(removeFixtures)

describe('publish options', () => {
  test('requires a registry URL', () => {
    expect(() => publishOptions([])).toThrow('Pass the registry to publish to.')

    expect(() => publishOptions(['--registry', 'npmjs'])).toThrow(
      'Expected an http or https registry URL. Got "npmjs".',
    )

    expect(() => publishOptions(['--registry'])).toThrow()

    expect(() =>
      publishOptions(['--registry', 'https://x.test', '--tag', 'next']),
    ).toThrow()
  })

  test('recognizes npmjs and chooses the mode', () => {
    expect(
      publishOptions(['--registry', 'https://registry.npmjs.org']),
    ).toEqual({
      registry: 'https://registry.npmjs.org/',
      npmjs: true,
      mode: 'publish',
    })

    expect(
      publishOptions([
        '--registry',
        'https://npm.pkg.github.com',
        '--check-only',
      ]),
    ).toEqual({
      registry: 'https://npm.pkg.github.com/',
      npmjs: false,
      mode: 'check',
    })

    expect(
      publishOptions(['--registry', 'https://registry.npmjs.org', '--create'])
        .mode,
    ).toBe('create')
  })

  test('limits --create to npmjs and rejects it with --check-only', () => {
    expect(() =>
      publishOptions(['--registry', 'https://npm.pkg.github.com', '--create']),
    ).toThrow('--create applies only to https://registry.npmjs.org')

    expect(() =>
      publishOptions([
        '--registry',
        'https://registry.npmjs.org',
        '--create',
        '--check-only',
      ]),
    ).toThrow('Pass --check-only or --create, not both.')
  })

  test('requires an npm that supports trusted publishing', () => {
    expect(() => requireTrustedPublishingNpm('10.9.4')).toThrow(
      'Trusted publishing to npmjs needs npm >=11.5.1. Found npm 10.9.4.',
    )

    expect(() => requireTrustedPublishingNpm('11.5.1')).not.toThrow()
    expect(() => requireTrustedPublishingNpm('12.2.3')).not.toThrow()
  })

  test('names the missing packages and the --create step', () => {
    const steps = bootstrapSteps([launcher, darwinArm64])

    expect(steps).toContain(
      `npmjs has no package named ${launcher}, ${darwinArm64}.`,
    )

    expect(steps).toContain('--registry https://registry.npmjs.org --create')
  })
})

type Fixture = {
  readonly root: string
  readonly tarball: (name: string) => Uint8Array
  readonly manifest: (name: string) => Record<string, unknown>
}

function draftTarballs(): Fixture {
  const root = directory('atlas-publish-')
  const tarballs = join(root, 'dist', 'tarballs')
  mkdirSync(tarballs, { recursive: true })

  const path = (name: string) =>
    join(tarballs, `mivernlabs-${name}-${version}.tgz`)

  const manifest = (name: string) => ({ name: `@mivernlabs/${name}`, version })

  for (const name of names) {
    const binary = tarMember(`package/${name}`, Buffer.from(name), 0o755)
    writePackageTarball(path(name), manifest(name), [binary])
  }

  return {
    root,
    tarball: (name) => readFileSync(path(name.replace('@mivernlabs/', ''))),
    manifest: (name) => manifest(name.replace('@mivernlabs/', '')),
  }
}

// A .npmrc that maps the scope to an unreachable registry, so a run that
// reaches the fake registry proves the --@mivernlabs:registry flag wins.
async function runPublish(
  fixture: Fixture,
  registry: string,
  args: readonly string[],
) {
  const npmrc = join(fixture.root, '.npmrc')
  const globalNpmrc = join(fixture.root, 'global.npmrc')
  const { host } = new URL(registry)

  writeFileSync(
    npmrc,
    `@mivernlabs:registry=http://127.0.0.1:9/\n//${host}/:_authToken=test-token\n`,
  )

  writeFileSync(globalNpmrc, '')

  // Spawn asynchronously so this process keeps serving the fake registry.
  const child = Bun.spawn(
    [process.execPath, script, '--registry', registry, ...args],
    {
      cwd: fixture.root,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...process.env,
        npm_config_userconfig: npmrc,
        npm_config_globalconfig: globalNpmrc,
        npm_config_update_notifier: 'false',
        npm_config_audit: 'false',
        npm_config_fund: 'false',
      },
    },
  )

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  return { success: exitCode === 0, stdout, stderr }
}

// publish.ts runs on the Linux release runner, and these cases spawn npm.
const registryTest = test.skipIf(process.platform === 'win32')

registryTest(
  'publishes only what the registry lacks, through the scoped registry flag, launcher last',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      registry.add(
        darwinArm64,
        version,
        fixture.manifest(darwinArm64),
        fixture.tarball(darwinArm64),
      )

      registry.add(darwinX64, '0.0.1', { name: darwinX64 }, Buffer.from('old'))

      const run = await runPublish(fixture, registry.url, [])

      expect(run.stderr).not.toContain('npm error')
      expect(run.success).toBe(true)

      expect(run.stdout).toContain(
        `${darwinArm64}@${version} already matches the draft release package.`,
      )

      expect(run.stdout).toContain(
        `${darwinX64}@${version} is absent from the registry.`,
      )

      expect(run.stdout).toContain(
        `${launcher} does not exist on the registry.`,
      )

      const expected = names
        .map((name) => `@mivernlabs/${name}`)
        .filter((name) => name !== darwinArm64)
        .map((name) => ({ name, access: null }))

      expect(registry.published).toEqual(expected)
    } finally {
      registry.stop()
    }
  },
  120_000,
)

registryTest(
  'stops before any publish when a registry version differs from the draft',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      registry.add(
        darwinArm64,
        version,
        fixture.manifest(darwinArm64),
        Buffer.from('other'),
      )

      const run = await runPublish(fixture, registry.url, [])

      expect(run.success).toBe(false)

      expect(run.stderr).toContain(
        `${darwinArm64}@${version} differs from the draft release package.`,
      )

      expect(registry.published).toEqual([])
    } finally {
      registry.stop()
    }
  },
  120_000,
)

registryTest(
  'checks every package and publishes nothing with --check-only',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      registry.add(
        launcher,
        version,
        fixture.manifest(launcher),
        fixture.tarball(launcher),
      )

      const run = await runPublish(fixture, registry.url, ['--check-only'])

      expect(run.success).toBe(true)

      expect(run.stdout).toContain(
        `${launcher}@${version} already matches the draft release package.`,
      )

      expect(run.stdout).toContain(
        '8 of 9 packages are not published yet, and none differs from the draft release.',
      )

      expect(registry.published).toEqual([])
    } finally {
      registry.stop()
    }
  },
  120_000,
)
