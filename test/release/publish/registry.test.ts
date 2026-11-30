import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { version } from '../../../package.json'
import { homesSupport } from '../../support/index.ts'
import { writePackageTarball } from '../tarball-fixture.ts'
import { fakeRegistry } from './fake-registry.ts'
import {
  darwinArm64,
  darwinX64,
  draftTarballs,
  launcher,
  names,
  publishScript,
  runPublish,
  type Fixture,
} from './fixture.ts'

afterEach(homesSupport.removeFixtures)

function publish(fixture: Fixture, registry: string, extra: string[] = []) {
  return runPublish(fixture, {
    entry: publishScript,
    registry,
    args: [
      '--registry',
      registry,
      '--manifest',
      fixture.manifestPath,
      ...extra,
    ],
  })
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
        fixture.packageJson(darwinArm64),
        fixture.tarball(darwinArm64),
      )

      registry.add(darwinX64, '0.0.1', { name: darwinX64 }, Buffer.from('old'))

      const run = await publish(fixture, registry.url)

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
        fixture.packageJson(darwinArm64),
        Buffer.from('other'),
      )

      const run = await publish(fixture, registry.url)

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
        fixture.packageJson(launcher),
        fixture.tarball(launcher),
      )

      const run = await publish(fixture, registry.url, ['--check-only'])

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

registryTest(
  'refuses a tarball that differs from the draft manifest before it contacts the registry',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    const tarball = join(
      fixture.root,
      'dist',
      'tarballs',
      `mivernlabs-atlas-${version}.tgz`,
    )

    try {
      writePackageTarball(tarball, fixture.packageJson(launcher), [])

      for (const mode of [[], ['--check-only']]) {
        const run = await publish(fixture, registry.url, mode)

        expect(run.success).toBe(false)

        expect(run.stderr).toContain(
          `mivernlabs-atlas-${version}.tgz does not match ${fixture.manifestPath}. No packages were published.`,
        )
      }

      expect(registry.requests).toEqual([])
    } finally {
      registry.stop()
    }
  },
  120_000,
)

registryTest(
  'refuses to run without a readable manifest that lists every tarball',
  async () => {
    const fixture = draftTarballs()
    const registry = fakeRegistry()

    try {
      const unlisted = `${fixture.manifestPath}.partial`
      writeFileSync(unlisted, 'not a checksum line\n')

      const partial = await runPublish(fixture, {
        entry: publishScript,
        registry: registry.url,
        args: ['--registry', registry.url, '--manifest', unlisted],
      })

      expect(partial.success).toBe(false)

      expect(partial.stderr).toContain(
        `${unlisted} lists no mivernlabs-atlas-darwin-arm64-${version}.tgz.`,
      )

      rmSync(fixture.manifestPath)
      const missing = await publish(fixture, registry.url)

      expect(missing.success).toBe(false)

      expect(missing.stderr).toContain(
        `Could not read ${fixture.manifestPath}. Take RELEASE_ASSET_SHA256SUMS from the draft-manifest artifact of the release run with scripts/release/fetch-draft-manifest.sh first.`,
      )

      const withoutFlag = await runPublish(fixture, {
        entry: publishScript,
        registry: registry.url,
        args: ['--registry', registry.url],
      })

      expect(withoutFlag.success).toBe(false)

      expect(withoutFlag.stderr).toContain(
        'Pass the RELEASE_ASSET_SHA256SUMS from the draft-manifest artifact with --manifest.',
      )

      expect(registry.requests).toEqual([])
    } finally {
      registry.stop()
    }
  },
  120_000,
)

registryTest(
  'publishes the copies it checked when a tarball changes after the check',
  async () => {
    const fixture = draftTarballs()
    const original = fixture.tarball(launcher)

    const swapped = join(
      fixture.root,
      'dist',
      'tarballs',
      `mivernlabs-atlas-${version}.tgz`,
    )

    // The first publish stands in for a long 2FA wait, during which the launcher tarball changes.
    const registry = fakeRegistry((name) => {
      if (name === names[0])
        writePackageTarball(swapped, fixture.packageJson(launcher), [])
    })

    try {
      const run = await publish(fixture, registry.url)

      expect(run.stderr).not.toContain('npm error')
      expect(run.success).toBe(true)
      expect(registry.published.map(({ name }) => name)).toEqual(names)

      expect(registry.tarballOf(launcher, version)).toEqual(
        new Uint8Array(original),
      )
    } finally {
      registry.stop()
    }
  },
  120_000,
)
