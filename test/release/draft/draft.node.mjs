import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  fixture,
  manifest,
  prepare,
  release,
  runScript,
  seed,
  seedReleases,
} from './fixture.mjs'

function runDraft(root, expectedError) {
  runScript(root, 'draft.sh', expectedError)
}

test('reuses valid assets and replaces starter, wrong-size and wrong-hash assets', (t) => {
  const root = fixture(t)

  prepare(root, {
    starter: 'abc',
    short: 'abc',
    corrupt: 'abc',
    good: 'abc',
    legacy: 'abc',
    'legacy-corrupt': 'abc',
  })

  const before = seed(root, [
    {
      name: manifest,
      contents: readFileSync(join(root, 'dist/release', manifest)),
    },
    { name: 'starter', contents: '', state: 'starter' },
    { name: 'short', contents: 'ab' },
    { name: 'corrupt', contents: 'xyz' },
    { name: 'good', contents: 'abc' },
    { name: 'legacy', contents: 'abc', omitDigest: true },
    { name: 'legacy-corrupt', contents: 'xyz', omitDigest: true },
  ])

  runDraft(root)

  const after = JSON.parse(readFileSync(join(root, 'assets.json'), 'utf8'))
  for (const name of [manifest, 'good', 'legacy'])
    assert.equal(
      after.find((asset) => asset.name === name).id,
      before.find((asset) => asset.name === name).id,
    )

  for (const name of ['starter', 'short', 'corrupt', 'legacy-corrupt']) {
    const repaired = after.find((asset) => asset.name === name)
    assert.notEqual(repaired.id, before.find((asset) => asset.name === name).id)
    assert.equal(repaired.state, 'uploaded')
    assert.equal(readFileSync(join(root, 'dist/draft', name), 'utf8'), 'abc')
  }
})

test('replaces a starter checksum manifest before resuming the upload', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })
  seed(root, [{ name: manifest, contents: '', state: 'starter' }])

  runDraft(root)

  assert.deepEqual(
    readFileSync(join(root, 'dist/draft', manifest)),
    readFileSync(join(root, 'dist/release', manifest)),
  )
})

test('waits for a newly created release to appear in the list', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })
  seed(root, [])
  seedReleases(root, [[]])

  runDraft(root)

  assert.equal(readFileSync(join(root, 'dist/draft', 'binary'), 'utf8'), 'abc')
})

test('stops when a published release needs a different asset', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })
  seedReleases(root, [[{ ...release, draft: false }]])

  seed(root, [
    {
      name: manifest,
      contents: readFileSync(join(root, 'dist/release', manifest)),
    },
    { name: 'binary', contents: 'xyz' },
  ])

  runDraft(root, /published release for v0\.2\.0 needs a different binary/)
})

test('stops for manual recovery when the manifest differs and other assets exist', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })

  seed(root, [
    { name: manifest, contents: 'broken manifest' },
    { name: 'binary', contents: 'abc' },
  ])

  runDraft(
    root,
    /other assets and its RELEASE_ASSET_SHA256SUMS does not match.*Manual recovery in contributing\/releasing\.md/,
  )
})

test('leaves a complete draft intact when the rebuilt bytes differ', (t) => {
  const root = fixture(t)
  const prepared = join(root, 'dist/release')
  prepare(root, { binary: 'abc' })

  seed(
    root,
    readdirSync(prepared).map((name) => ({
      name,
      contents: readFileSync(join(prepared, name)),
    })),
  )

  prepare(root, { binary: 'xyz' })

  runDraft(
    root,
    /RELEASE_ASSET_SHA256SUMS does not match.*Manual recovery in contributing\/releasing\.md/,
  )

  assert.equal(readFileSync(join(root, 'remote', 'binary'), 'utf8'), 'abc')
})

test('keeps the bytes of a saved draft copy when Re-run all jobs prepared new ones', (t) => {
  const root = fixture(t)
  const prepared = join(root, 'dist/release')
  const saved = join(root, 'dist/saved-draft')
  prepare(root, { binary: 'abc' })

  seed(
    root,
    readdirSync(prepared).map((name) => ({
      name,
      contents: readFileSync(join(prepared, name)),
    })),
  )

  mkdirSync(saved)
  for (const name of readdirSync(prepared))
    copyFileSync(join(prepared, name), join(saved, name))

  prepare(root, { binary: 'xyz' })

  runDraft(root)

  assert.equal(readFileSync(join(root, 'remote', 'binary'), 'utf8'), 'abc')
  assert.equal(readFileSync(join(root, 'dist/draft', 'binary'), 'utf8'), 'abc')
})

test('names an unlisted draft asset and stops for manual recovery', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })

  seed(root, [
    {
      name: manifest,
      contents: readFileSync(join(root, 'dist/release', manifest)),
    },
    { name: 'extra.tgz', contents: 'unexpected' },
  ])

  runDraft(
    root,
    /unlisted asset extra\.tgz.*Manual recovery in contributing\/releasing\.md/,
  )
})

test('stops when the same tag appears on multiple pages of releases', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })
  seed(root, [])
  seedReleases(root, [[release], [{ ...release, id: 2 }]])

  runDraft(root, /Multiple releases exist for v0\.2\.0/)
})
