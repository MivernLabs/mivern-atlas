import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  fixture,
  manifest,
  prepare,
  release,
  releases,
  runScript,
  seed,
  seedReleases,
} from './fixture.mjs'

// A draft that holds exactly the prepared assets, and the draft-manifest
// artifact that the release job downloads to dist/.
function completeDraft(t, overrides = {}) {
  const root = fixture(t)
  const prepared = join(root, 'dist/release')
  prepare(root, { binary: 'abc', 'atlas.tgz': 'tarball' })
  copyFileSync(join(prepared, manifest), join(root, 'dist', manifest))

  const entries = readdirSync(prepared).map((name) => ({
    name,
    contents: readFileSync(join(prepared, name)),
    ...overrides[name],
  }))

  return { root, entries }
}

function isDraft(root) {
  return releases(root)[0][0].draft
}

test('publishes the draft when every asset matches the manifest', (t) => {
  const { root, entries } = completeDraft(t)
  seed(root, entries)

  runScript(root, 'finish-release.sh')

  assert.equal(isDraft(root), false)
})

test('downloads and checks an asset that the API reports without a digest', (t) => {
  const { root, entries } = completeDraft(t, { binary: { omitDigest: true } })
  seed(root, entries)

  runScript(root, 'finish-release.sh')

  assert.equal(isDraft(root), false)
})

test('keeps the draft when an asset was replaced after the draft job checked it', (t) => {
  const { root, entries } = completeDraft(t, {
    binary: { contents: 'replaced' },
  })

  seed(root, entries)

  runScript(
    root,
    'finish-release.sh',
    /binary on the release for v0\.2\.0 differs from RELEASE_ASSET_SHA256SUMS/,
  )

  assert.equal(isDraft(root), true)
})

test('keeps the draft when a replaced asset has no digest', (t) => {
  const { root, entries } = completeDraft(t, {
    binary: { contents: 'replaced', omitDigest: true },
  })

  seed(root, entries)

  runScript(root, 'finish-release.sh', /binary on the release .* differs/)
  assert.equal(isDraft(root), true)
})

test('keeps the draft when the release holds an unlisted or a missing asset', (t) => {
  const extra = completeDraft(t)
  seed(extra.root, [...extra.entries, { name: 'extra.tgz', contents: 'x' }])

  runScript(
    extra.root,
    'finish-release.sh',
    /does not hold exactly the assets that RELEASE_ASSET_SHA256SUMS lists/,
  )

  assert.equal(isDraft(extra.root), true)

  const missing = completeDraft(t)

  seed(
    missing.root,
    missing.entries.filter(({ name }) => name !== 'atlas.tgz'),
  )

  runScript(missing.root, 'finish-release.sh', /does not hold exactly/)
  assert.equal(isDraft(missing.root), true)
})

test('keeps the draft when its manifest differs from the one the draft job verified', (t) => {
  const { root, entries } = completeDraft(t, {
    [manifest]: { contents: 'another manifest' },
  })

  seed(root, entries)

  runScript(
    root,
    'finish-release.sh',
    /RELEASE_ASSET_SHA256SUMS on the release/,
  )

  assert.equal(isDraft(root), true)
})

test('stops when no release exists for the tag', (t) => {
  const { root } = completeDraft(t)
  seedReleases(root, [[{ ...release, id: 9, tag_name: 'v0.1.0' }]])

  runScript(root, 'finish-release.sh', /No release exists for v0\.2\.0/)
})
