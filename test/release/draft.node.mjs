import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const scripts = new URL('../../scripts/release/', import.meta.url)
const manifest = 'RELEASE_ASSET_SHA256SUMS'
const commit = 'commit-for-draft-test'
const digest = (contents) => createHash('sha256').update(contents).digest('hex')
const checksum = (name, contents) => `${digest(contents)}  ${name}\n`

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-draft-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  for (const directory of ['dist/release', 'scripts/release', 'mock', 'remote'])
    mkdirSync(join(root, directory), { recursive: true })

  copyFileSync(
    new URL('verify-tag.sh', scripts),
    join(root, 'scripts/release/verify-tag.sh'),
  )

  copyFileSync(
    new URL('draft-gh.mjs', import.meta.url),
    join(root, 'mock/gh.mjs'),
  )

  writeFileSync(
    join(root, 'mock/gh'),
    '#!/bin/sh\nexec "$ATLAS_TEST_NODE" ./mock/gh.mjs "$@"\n',
    { mode: 0o755 },
  )

  return root
}

function runDraft(root) {
  const result = spawnSync('bash', [new URL('draft.sh', scripts).pathname], {
    cwd: root,
    env: {
      ...process.env,
      PATH: join(root, 'mock') + ':' + process.env.PATH,
      ATLAS_TEST_NODE: process.execPath,
      GH_REPO: 'example/atlas',
      GITHUB_SHA: commit,
      TAG: 'v0.2.0',
    },
    encoding: 'utf8',
    timeout: 30_000,
  })

  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr + result.stdout)
}

function prepare(root, payload) {
  const names = Object.keys(payload)
  const sums = names.map((name) => checksum(name, payload[name])).join('')
  const files = { ...payload, SHA256SUMS: sums, BUILD_COMMIT: commit }
  const entries = Object.entries(files)

  const checksums = entries
    .map(([name, contents]) => checksum(name, contents))
    .join('')

  for (const [name, contents] of [...entries, [manifest, checksums]])
    writeFileSync(join(root, 'dist/release', name), contents)
}

function seed(root, entries) {
  const assets = entries.map(
    ({ name, contents, state = 'uploaded', omitDigest = false }, index) => {
      writeFileSync(join(root, 'remote', name), contents)

      return {
        name,
        id: index + 1,
        state,
        size: contents.length,
        digest: omitDigest ? undefined : 'sha256:' + digest(contents),
      }
    },
  )

  writeFileSync(join(root, 'assets.json'), JSON.stringify(assets))

  return assets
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
