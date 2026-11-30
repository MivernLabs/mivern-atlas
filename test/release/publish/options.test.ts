import { describe, expect, test } from 'bun:test'
import {
  bootstrapSteps,
  publishOptions,
  requireTrustedPublishingNpm,
} from '../../../scripts/release/publish/index'
import { darwinArm64, launcher } from './fixture.ts'

const manifest = ['--manifest', 'dist/RELEASE_ASSET_SHA256SUMS']

describe('publish options', () => {
  test('requires a registry URL and the draft manifest', () => {
    expect(() => publishOptions(manifest)).toThrow(
      'Pass the registry to publish to.',
    )

    expect(() => publishOptions(['--registry', 'https://x.test'])).toThrow(
      'Pass the RELEASE_ASSET_SHA256SUMS from the draft-manifest artifact with --manifest.',
    )

    expect(() => publishOptions(['--registry', 'npmjs', ...manifest])).toThrow(
      'Expected an http or https registry URL. Got "npmjs".',
    )

    expect(() => publishOptions(['--registry'])).toThrow()

    expect(() =>
      publishOptions([
        '--registry',
        'https://x.test',
        ...manifest,
        '--tag',
        'next',
      ]),
    ).toThrow()
  })

  test('recognizes npmjs and chooses the mode', () => {
    expect(
      publishOptions(['--registry', 'https://registry.npmjs.org', ...manifest]),
    ).toEqual({
      registry: 'https://registry.npmjs.org/',
      npmjs: true,
      mode: 'publish',
      manifest: 'dist/RELEASE_ASSET_SHA256SUMS',
    })

    expect(
      publishOptions([
        '--registry',
        'https://npm.pkg.github.com',
        ...manifest,
        '--check-only',
      ]),
    ).toMatchObject({ npmjs: false, mode: 'check' })

    expect(
      publishOptions([
        '--registry',
        'https://registry.npmjs.org',
        ...manifest,
        '--create',
      ]).mode,
    ).toBe('create')
  })

  test.each([
    'http://registry.npmjs.org',
    'https://registry.npmjs.org:8443',
    'https://registry.npmjs.org/mirror/',
    'https://user@registry.npmjs.org',
  ])('treats %s as another registry', (registry) => {
    expect(publishOptions(['--registry', registry, ...manifest]).npmjs).toBe(
      false,
    )
  })

  test('limits --create to npmjs and rejects it with --check-only', () => {
    expect(() =>
      publishOptions([
        '--registry',
        'https://npm.pkg.github.com',
        ...manifest,
        '--create',
      ]),
    ).toThrow('--create applies only to https://registry.npmjs.org/')

    expect(() =>
      publishOptions([
        '--registry',
        'https://registry.npmjs.org',
        ...manifest,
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

    expect(steps).toContain(
      'bash scripts/release/fetch-draft-manifest.sh <run-id> --tarballs dist/tarballs',
    )

    expect(steps).not.toContain('from the draft release')

    expect(steps).toContain(
      '--registry https://registry.npmjs.org --manifest dist/RELEASE_ASSET_SHA256SUMS --create',
    )
  })
})
