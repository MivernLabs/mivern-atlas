import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A project folder with the release shell scripts, a fake gh on PATH and the
// fake release state that gh.mjs reads and writes.
const scripts = new URL('../../../scripts/release/', import.meta.url)

export const manifest = 'RELEASE_ASSET_SHA256SUMS'
export const commit = 'commit-for-draft-test'

export const release = {
  id: 1,
  tag_name: 'v0.2.0',
  draft: true,
  upload_url:
    'https://uploads.github.com/repos/example/atlas/releases/1/assets{?name,label}',
}

const digest = (contents) => createHash('sha256').update(contents).digest('hex')

export const checksum = (name, contents) => `${digest(contents)}  ${name}\n`

export function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-draft-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  for (const directory of ['dist/release', 'scripts/release', 'mock', 'remote'])
    mkdirSync(join(root, directory), { recursive: true })

  for (const script of ['verify-tag.sh', 'github-release.sh'])
    copyFileSync(
      new URL(script, scripts),
      join(root, 'scripts/release', script),
    )

  copyFileSync(new URL('gh.mjs', import.meta.url), join(root, 'mock/gh.mjs'))

  writeFileSync(
    join(root, 'mock/gh'),
    '#!/bin/sh\nexec "$ATLAS_TEST_NODE" ./mock/gh.mjs "$@"\n',
    { mode: 0o755 },
  )

  seedReleases(root, [[release]])
  writeFileSync(join(root, 'assets.json'), '[]')

  return root
}

// With immutable set, the fake GitHub makes the release immutable on publish.
// gh.mjs documents the other options.
export function seedReleases(root, pages, options = {}) {
  writeFileSync(
    join(root, 'releases.json'),
    JSON.stringify({ pages, immutable: false, ...options }),
  )
}

export function releases(root) {
  return JSON.parse(readFileSync(join(root, 'releases.json'), 'utf8')).pages
}

// Runs a release script, given as a name or as [name, ...args]. A failing run
// must exit 1 with the expected message and leave the draft's assets as they
// were. Returns what the script wrote to $GITHUB_OUTPUT, stdout and stderr.
export function runScript(root, command, expectedError) {
  const [script, ...args] = [command].flat()
  const assetsFile = join(root, 'assets.json')
  const before = existsSync(assetsFile) ? readFileSync(assetsFile) : undefined
  const output = join(root, 'github-output')
  writeFileSync(output, '')

  const result = spawnSync(
    'bash',
    [new URL(script, scripts).pathname, ...args],
    {
      cwd: root,
      env: {
        ...process.env,
        PATH: join(root, 'mock') + ':' + process.env.PATH,
        ATLAS_TEST_NODE: process.execPath,
        GH_REPO: 'example/atlas',
        GITHUB_SHA: commit,
        GITHUB_RUN_ID: '42',
        GITHUB_OUTPUT: output,
        TAG: release.tag_name,
      },
      encoding: 'utf8',
      timeout: 30_000,
    },
  )

  assert.ifError(result.error)

  if (expectedError) {
    assert.equal(result.status, 1, result.stderr + result.stdout)
    assert.match(result.stderr, expectedError)
    assert.deepEqual(readFileSync(assetsFile), before)
  } else {
    assert.equal(result.status, 0, result.stderr + result.stdout)
  }

  return {
    output: readFileSync(output, 'utf8'),
    stdout: result.stdout,
    stderr: result.stderr,
  }
}

export function prepare(root, payload, folder = 'dist/release') {
  const names = Object.keys(payload)
  const sums = names.map((name) => checksum(name, payload[name])).join('')
  const files = { ...payload, SHA256SUMS: sums, BUILD_COMMIT: commit }
  const entries = Object.entries(files)

  const checksums = entries
    .map(([name, contents]) => checksum(name, contents))
    .join('')

  mkdirSync(join(root, folder), { recursive: true })

  for (const [name, contents] of [...entries, [manifest, checksums]])
    writeFileSync(join(root, folder, name), contents)
}

export function seed(root, entries) {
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
