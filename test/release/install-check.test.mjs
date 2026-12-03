import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const cleanup = new URL(
  '../../scripts/release/temporary-folder.mjs',
  import.meta.url,
)

const folder = 'atlas-npm-install-fixture'
const removalFailure = 'simulated removal failure'
const warning = `Could not remove temporary folder ${folder} (${removalFailure}).`

// Runs the helper in a child process. The removal fails with `code` until
// attempt `succeedOn`, and each call prints its options on stdout.
function runCleanup({ windows, code, succeedOn = 0, checkFails = false }) {
  const script = `
    import { removeTemporaryFolder } from ${JSON.stringify(cleanup.href)}

    let calls = 0

    try {
      if (${checkFails}) throw new Error('smoke check failed')
    } finally {
      removeTemporaryFolder(${JSON.stringify(folder)}, {
        windows: ${windows},
        sleep: () => {},
        remove: (path, options) => {
          calls += 1
          process.stdout.write(JSON.stringify({ path, options }) + '\\n')

          if (calls === ${succeedOn}) return

          throw Object.assign(new Error(${JSON.stringify(removalFailure)}), {
            code: ${JSON.stringify(code)},
          })
        },
      })
    }
  `

  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', script],
    { encoding: 'utf8', timeout: 5_000 },
  )

  if (result.error) throw result.error

  const calls = result.stdout.trim().split('\n').filter(Boolean)

  return { ...result, calls: calls.map((line) => JSON.parse(line)) }
}

test('Windows warns on every lock code instead of failing a passing check', () => {
  for (const code of ['EBUSY', 'EPERM', 'ENOTEMPTY']) {
    const result = runCleanup({ windows: true, code })

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.calls.length, 10)
    assert.equal(result.stderr.trim(), warning)
  }
})

test('Windows retries a lock until removal succeeds', () => {
  const result = runCleanup({ windows: true, code: 'EBUSY', succeedOn: 3 })

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.calls.length, 3)
  assert.equal(result.stderr, '')

  assert.deepEqual(result.calls[0], {
    path: folder,
    options: { recursive: true, force: true },
  })
})

test('a persistent lock keeps the check result', () => {
  const failed = runCleanup({ windows: true, code: 'EBUSY', checkFails: true })

  assert.equal(failed.status, 1, failed.stderr)
  assert.ok(failed.stderr.includes(warning))
  assert.match(failed.stderr, /^error: smoke check failed$/im)
})

test('cleanup propagates non-lock errors on Windows and every error elsewhere', () => {
  const windows = runCleanup({ windows: true, code: 'EIO' })
  const otherPlatform = runCleanup({ windows: false, code: 'EBUSY' })

  assert.equal(windows.status, 1, windows.stderr)
  assert.equal(windows.calls.length, 1)
  assert.match(windows.stderr, /^error: simulated removal failure$/im)
  assert.match(windows.stderr, /code: ['"]EIO['"]/)
  assert.ok(!windows.stderr.includes(warning))

  assert.equal(otherPlatform.status, 1, otherPlatform.stderr)
  assert.equal(otherPlatform.calls.length, 1)
  assert.match(otherPlatform.stderr, /^error: simulated removal failure$/im)
  assert.match(otherPlatform.stderr, /code: ['"]EBUSY['"]/)
  assert.ok(!otherPlatform.stderr.includes(warning))
})
