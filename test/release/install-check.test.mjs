import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const cleanup = new URL(
  '../../scripts/release/install-cleanup.mjs',
  import.meta.url,
)

const folder = 'atlas-npm-install-fixture'
const removalFailure = 'simulated removal failure'
const warning = `Could not remove temporary npm install folder ${folder} (${removalFailure}).`

function runCleanup({ windows, code, checkFails = false }) {
  const script = `
    import { cleanInstallFolder } from ${JSON.stringify(cleanup.href)}

    try {
      if (${checkFails}) throw new Error('smoke check failed')
    } finally {
      cleanInstallFolder(${JSON.stringify(folder)}, ${windows}, (path, options) => {
        process.stdout.write(JSON.stringify({ path, options }))
        throw Object.assign(new Error(${JSON.stringify(removalFailure)}), {
          code: ${JSON.stringify(code)},
        })
      })
    }
  `

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', script],
    { encoding: 'utf8', timeout: 5_000 },
  )

  if (result.error) throw result.error

  return result
}

test('Windows warns on every lock code instead of failing a passing check', () => {
  for (const code of ['EPERM', 'ENOTEMPTY']) {
    const result = runCleanup({ windows: true, code })

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr.trim(), warning)
  }
})

test('Windows passes retry options, warns on a persistent lock and keeps the check result', () => {
  const passed = runCleanup({ windows: true, code: 'EBUSY' })

  assert.equal(passed.status, 0, passed.stderr)

  assert.deepEqual(JSON.parse(passed.stdout), {
    path: folder,
    options: { recursive: true, force: true, maxRetries: 10, retryDelay: 200 },
  })

  assert.equal(passed.stderr.trim(), warning)

  const failed = runCleanup({ windows: true, code: 'EBUSY', checkFails: true })

  assert.equal(failed.status, 1, failed.stderr)
  assert.ok(failed.stderr.includes(warning))
  assert.match(failed.stderr, /^error: smoke check failed$/im)
})

test('cleanup propagates non-lock errors on Windows and every error elsewhere', () => {
  const windows = runCleanup({ windows: true, code: 'EIO' })
  const otherPlatform = runCleanup({ windows: false, code: 'EBUSY' })

  assert.equal(windows.status, 1, windows.stderr)
  assert.match(windows.stderr, /^error: simulated removal failure$/im)
  assert.match(windows.stderr, /code: ['"]EIO['"]/)
  assert.ok(!windows.stderr.includes(warning))

  assert.equal(otherPlatform.status, 1, otherPlatform.stderr)

  assert.deepEqual(JSON.parse(otherPlatform.stdout), {
    path: folder,
    options: { recursive: true, force: true },
  })

  assert.match(otherPlatform.stderr, /^error: simulated removal failure$/im)
  assert.match(otherPlatform.stderr, /code: ['"]EBUSY['"]/)
  assert.ok(!otherPlatform.stderr.includes(warning))
})
