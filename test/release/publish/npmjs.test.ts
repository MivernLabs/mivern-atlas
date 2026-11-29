import { afterEach, expect, test } from 'bun:test'
import { homesSupport } from '../../support/index.ts'
import { fakeRegistry } from './fake-registry.ts'
import {
  darwinX64,
  draftTarballs,
  launcher,
  names,
  npmjsEntry,
  npmReporting,
  runPublish,
  type Fixture,
} from './fixture.ts'

afterEach(homesSupport.removeFixtures)

const windowsArm64 = '@mivernlabs/atlas-windows-arm64'

// npmjs-entry.ts applies the npmjs rules to the fake registry. The npm shim
// controls the version that the trusted publishing check reads.
function publishToNpmjs(
  fixture: Fixture,
  registry: string,
  options: { mode: 'publish' | 'create'; npmVersion: string; oidc?: boolean },
) {
  return runPublish(fixture, {
    entry: npmjsEntry,
    registry,
    oidc: options.oidc,
    pathPrefix: npmReporting(options.npmVersion),
    args: [
      options.mode,
      '--registry',
      registry,
      '--manifest',
      fixture.manifestPath,
    ],
  })
}

function existingNames(
  registry: ReturnType<typeof fakeRegistry>,
  except: readonly string[],
): void {
  for (const name of names.filter((name) => !except.includes(name)))
    registry.add(name, '0.0.1', { name }, Buffer.from('old'))
}

// publish.ts runs on the Linux release runner, and these cases spawn npm.
const npmjsTest = test.skipIf(process.platform === 'win32')

npmjsTest(
  'stops with the bootstrap steps when a package name is missing',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      existingNames(registry, [darwinX64, launcher])

      const run = await publishToNpmjs(fixture, registry.url, {
        mode: 'publish',
        npmVersion: '12.2.3',
      })

      expect(run.success).toBe(false)

      expect(run.stderr).toContain(
        `npmjs has no package named ${darwinX64}, ${launcher}. Trusted publishing cannot create a package, so nothing was published.`,
      )

      expect(registry.published).toEqual([])
    } finally {
      registry.stop()
    }
  },
  120_000,
)

npmjsTest(
  'refuses an npm without trusted publishing in a job that uses OIDC, before it contacts the registry',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      const run = await publishToNpmjs(fixture, registry.url, {
        mode: 'publish',
        npmVersion: '10.9.4',
        oidc: true,
      })

      expect(run.success).toBe(false)

      expect(run.stderr).toContain(
        'Trusted publishing to npmjs needs npm >=11.5.1. Found npm 10.9.4.',
      )

      expect(registry.requests).toEqual([])
    } finally {
      registry.stop()
    }
  },
  120_000,
)

npmjsTest(
  'creates only the missing names, then publishes the rest with public access and the launcher last',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      existingNames(registry, [darwinX64, windowsArm64])

      const create = await publishToNpmjs(fixture, registry.url, {
        mode: 'create',
        npmVersion: '12.2.3',
      })

      expect(create.stderr).not.toContain('npm error')
      expect(create.success).toBe(true)

      expect(registry.published).toEqual([
        { name: darwinX64, access: 'public' },
        { name: windowsArm64, access: 'public' },
      ])

      const rest = await publishToNpmjs(fixture, registry.url, {
        mode: 'publish',
        npmVersion: '12.2.3',
      })

      expect(rest.stderr).not.toContain('npm error')
      expect(rest.success).toBe(true)

      const remaining = names
        .filter((name) => name !== darwinX64 && name !== windowsArm64)
        .map((name) => ({ name, access: 'public' }))

      expect(registry.published.slice(2)).toEqual(remaining)
      expect(remaining.at(-1)?.name).toBe(launcher)
    } finally {
      registry.stop()
    }
  },
  120_000,
)

npmjsTest(
  'publishes from a local npm session with an npm older than trusted publishing needs',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      existingNames(registry, [])

      const run = await publishToNpmjs(fixture, registry.url, {
        mode: 'publish',
        npmVersion: '10.9.4',
      })

      expect(run.stderr).not.toContain('npm error')
      expect(run.success).toBe(true)
      expect(registry.published.map(({ name }) => name)).toEqual(names)
    } finally {
      registry.stop()
    }
  },
  120_000,
)

npmjsTest(
  'publishes the versions existing platform packages lack before it creates the launcher',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      existingNames(registry, [windowsArm64, launcher])

      const run = await publishToNpmjs(fixture, registry.url, {
        mode: 'create',
        npmVersion: '12.2.3',
      })

      expect(run.stderr).not.toContain('npm error')
      expect(run.success).toBe(true)

      expect(registry.published).toEqual(
        names.map((name) => ({ name, access: 'public' })),
      )
    } finally {
      registry.stop()
    }
  },
  120_000,
)
