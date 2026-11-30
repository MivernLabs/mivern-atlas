import assert from 'node:assert/strict'
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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

// From the given asset listing on, GitHub reports binary with other bytes, as
// if an editor deleted it and uploaded a new file.
function replaceBinaryFrom(root, listing, seeded, { omitDigest = false } = {}) {
  const contents = 'replaced'
  mkdirSync(join(root, 'replaced'))
  writeFileSync(join(root, 'replaced/binary'), contents)

  const assets = seeded.map((asset) =>
    asset.name === 'binary'
      ? {
          ...asset,
          id: 99,
          size: contents.length,
          digest: omitDigest
            ? undefined
            : 'sha256:' + createHash('sha256').update(contents).digest('hex'),
        }
      : asset,
  )

  writeFileSync(
    join(root, 'replaced.json'),
    JSON.stringify({ from: listing, assets }),
  )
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

test('keeps the draft when an asset changes between the check and the publish request', (t) => {
  const { root, entries } = completeDraft(t)
  replaceBinaryFrom(root, 2, seed(root, entries))

  runScript(
    root,
    'finish-release.sh',
    /The assets on the release for v0\.2\.0 changed while this job checked them/,
  )

  assert.equal(isDraft(root), true)
})

test('fails when an asset changes as the release goes public', (t) => {
  const { root, entries } = completeDraft(t)
  replaceBinaryFrom(root, 3, seed(root, entries))

  runScript(
    root,
    'finish-release.sh',
    /binary on the release for v0\.2\.0 differs from RELEASE_ASSET_SHA256SUMS\. The release for v0\.2\.0 is public now/,
  )

  assert.equal(isDraft(root), false)
})

test('warns when the published release is not immutable', (t) => {
  const mutable = completeDraft(t)
  seed(mutable.root, mutable.entries)

  assert.match(
    runScript(mutable.root, 'finish-release.sh').stdout,
    /::warning::The release for v0\.2\.0 is not immutable/,
  )

  const immutable = completeDraft(t)
  seed(immutable.root, immutable.entries)
  seedReleases(immutable.root, [[release]], { immutable: true })

  assert.equal(runScript(immutable.root, 'finish-release.sh').stdout, '')
})

test('publishes under the tag when someone renames the draft after the lookup', (t) => {
  const { root, entries } = completeDraft(t)
  seed(root, entries)
  seedReleases(root, [[release]], { renameAfterLookup: 'v0.9.0' })

  runScript(root, 'finish-release.sh')

  assert.equal(releases(root)[0][0].tag_name, 'v0.2.0')
  assert.equal(isDraft(root), false)
})

test('fails when GitHub reports the published release under another tag', (t) => {
  const { root, entries } = completeDraft(t)
  seed(root, entries)
  seedReleases(root, [[release]], { reportTag: 'v0.9.0' })

  runScript(
    root,
    'finish-release.sh',
    /GitHub did not report release 1 as the published release for v0\.2\.0/,
  )
})

test('stops when it cannot hash the manifest instead of skipping its check', (t) => {
  const { root, entries } = completeDraft(t, {
    [manifest]: { contents: 'another manifest' },
  })

  seed(root, entries)

  const real = execFileSync('sh', ['-c', 'command -v sha256sum'], {
    encoding: 'utf8',
  }).trim()

  writeFileSync(
    join(root, 'mock/sha256sum'),
    `#!/bin/sh\nif [ "$1" = dist/${manifest} ]; then echo 'sha256sum: read error' >&2; exit 1; fi\nexec ${real} "$@"\n`,
    { mode: 0o755 },
  )

  runScript(root, 'finish-release.sh', /sha256sum: read error/)
  assert.equal(isDraft(root), true)
})

test('keeps the draft when an asset without a digest changes before the publish request', (t) => {
  const { root, entries } = completeDraft(t, { binary: { omitDigest: true } })
  replaceBinaryFrom(root, 2, seed(root, entries), { omitDigest: true })

  runScript(
    root,
    'finish-release.sh',
    /The assets on the release for v0\.2\.0 changed while this job checked them/,
  )

  assert.equal(isDraft(root), true)
})
