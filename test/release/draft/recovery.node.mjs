import assert from 'node:assert/strict'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixture, manifest, prepare, runScript } from './fixture.mjs'

const payload = { binary: 'abc', 'atlas.tgz': 'tarball' }

const recover = (folder = 'dist/draft') => [
  'fetch-draft-manifest.sh',
  '42',
  folder,
]

const trusted = (root) => join(root, 'dist', manifest)

// The tag run of release.yml saved the manifest of the prepared assets as its
// draft-manifest artifact. The maintainer downloaded the draft to dist/draft.
function recovery(t, draft = payload) {
  const root = fixture(t)
  prepare(root, payload)

  mkdirSync(join(root, 'artifact/draft-manifest'), { recursive: true })

  copyFileSync(
    join(root, 'dist/release', manifest),
    join(root, 'artifact/draft-manifest', manifest),
  )

  listArtifacts(root, [{ name: 'draft-manifest', expired: false }])
  prepare(root, draft, 'dist/draft')

  return root
}

function listArtifacts(root, artifacts) {
  writeFileSync(join(root, 'artifacts.json'), JSON.stringify({ artifacts }))
}

test('writes the artifact manifest once every draft file matches it', (t) => {
  const root = recovery(t)

  runScript(root, recover())

  assert.deepEqual(
    readFileSync(trusted(root)),
    readFileSync(join(root, 'artifact/draft-manifest', manifest)),
  )
})

test('checks a folder that holds only some of the assets', (t) => {
  const root = recovery(t)
  mkdirSync(join(root, 'dist/tarballs'))

  copyFileSync(
    join(root, 'dist/draft/atlas.tgz'),
    join(root, 'dist/tarballs/atlas.tgz'),
  )

  runScript(root, recover('dist/tarballs'))

  assert.ok(existsSync(trusted(root)))
})

test('rejects a replaced draft asset whose draft checksum file was replaced to match', (t) => {
  // prepare writes a draft manifest and SHA256SUMS that match the new bytes.
  const root = recovery(t, { ...payload, 'atlas.tgz': 'tampered' })

  runScript(
    root,
    recover(),
    /dist\/draft\/RELEASE_ASSET_SHA256SUMS differs from the draft-manifest artifact of run 42/,
  )

  assert.equal(existsSync(trusted(root)), false)

  rmSync(join(root, 'dist/draft', manifest))

  runScript(
    root,
    recover(),
    /differs from the draft-manifest artifact of run 42/,
  )

  assert.equal(existsSync(trusted(root)), false)
})

test('rejects a file that the artifact manifest does not list', (t) => {
  const root = recovery(t)
  writeFileSync(join(root, 'dist/draft/extra.tgz'), 'extra')

  runScript(
    root,
    recover(),
    /The draft-manifest artifact of run 42 lists no extra\.tgz/,
  )

  assert.equal(existsSync(trusted(root)), false)
})

test('stops when the draft-manifest artifact has expired, and never uses the draft manifest', (t) => {
  const root = recovery(t)

  listArtifacts(root, [
    {
      name: 'draft-manifest',
      expired: true,
      expires_at: '2026-01-01T00:00:00Z',
    },
  ])

  const { stderr } = runScript(
    root,
    recover(),
    /The draft-manifest artifact of run 42 expired at 2026-01-01T00:00:00Z/,
  )

  assert.match(stderr, /the draft's own RELEASE_ASSET_SHA256SUMS cannot vouch/)
  assert.equal(existsSync(trusted(root)), false)
})

test('stops when the run has no draft-manifest artifact', (t) => {
  const root = recovery(t)
  listArtifacts(root, [])

  runScript(root, recover(), /Run 42 has no draft-manifest artifact/)
  assert.equal(existsSync(trusted(root)), false)
})

test('stops when the run is not the tag run of release.yml at this commit', (t) => {
  for (const run of [
    { event: 'workflow_dispatch' },
    { head_branch: 'main' },
    { head_sha: 'another-commit' },
    { path: '.github/workflows/other.yml' },
  ]) {
    const root = recovery(t)
    writeFileSync(join(root, 'run.json'), JSON.stringify(run))

    runScript(
      root,
      recover(),
      /Run 42 is not the release\.yml run that the v0\.2\.0 push started/,
    )

    assert.equal(existsSync(trusted(root)), false)
  }
})
