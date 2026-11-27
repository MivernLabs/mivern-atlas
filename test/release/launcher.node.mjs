import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const target = `darwin-${process.arch}`
const scripts = new URL('../../scripts/release/', import.meta.url)
const macOnly = { skip: process.platform !== 'darwin', timeout: 10_000 }

function fixture(t, source) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-launcher-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const binaryPackage = join(
    root,
    'node_modules',
    '@mivernlabs',
    `atlas-${target}`,
  )

  mkdirSync(binaryPackage, { recursive: true })

  writeFileSync(
    join(binaryPackage, `atlas-${target}`),
    '#!/usr/bin/env node\n' + source,
    {
      mode: 0o755,
    },
  )

  for (const file of ['atlas.mjs', 'libc.mjs'])
    copyFileSync(new URL(file, scripts), join(root, file))

  return join(root, 'atlas.mjs')
}

test('passes through an ordinary exit code', macOnly, (t) => {
  const path = fixture(t, 'process.exit(42)')
  const run = spawnSync(process.execPath, [path], { timeout: 5_000 })

  assert.equal(run.status, 42)
})

for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) {
  test(`passes through child death from ${signal}`, macOnly, async (t) => {
    const path = fixture(
      t,
      `
      process.stdin.on('data', () => process.stdout.write('alive\\n'))
      setInterval(() => {}, 1000)
      process.stdout.write('ready\\n')
    `,
    )

    const child = spawn(process.execPath, [path], { detached: true })
    const exit = once(child, 'exit')

    t.after(() => {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    })

    const [ready] = await once(child.stdout, 'data', { signal: t.signal })
    assert.equal(ready.toString(), 'ready\n')

    if (signal === 'SIGINT') {
      // A launcher-only Ctrl+C must neither exit nor kill the child.
      child.kill('SIGINT')
      const alive = once(child.stdout, 'data', { signal: t.signal })
      child.stdin.write('ping\n')
      const [reply] = await alive
      assert.equal(reply.toString(), 'alive\n')

      process.kill(-child.pid, 'SIGINT')
    } else {
      child.kill(signal)
    }

    assert.deepEqual(await exit, [null, signal])
  })
}
