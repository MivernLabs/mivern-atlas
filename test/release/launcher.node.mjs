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

  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      optionalDependencies: {
        '@mivernlabs/atlas-darwin-arm64': '0.2.0',
        '@mivernlabs/atlas-darwin-x64': '0.2.0',
        '@mivernlabs/atlas-linux-x64': '0.2.0',
      },
    }),
  )

  return join(root, 'atlas.mjs')
}

function launchFor(t, platform, arch) {
  const path = fixture(t, 'process.exit(42)')

  const setup = `
    Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} })
    Object.defineProperty(process, 'arch', { value: ${JSON.stringify(arch)} })
  `

  const preload = 'data:text/javascript,' + encodeURIComponent(setup)

  return spawnSync(process.execPath, ['--import', preload, path], {
    encoding: 'utf8',
    timeout: 5_000,
  })
}

test('reports an unsupported platform and lists the available builds', (t) => {
  const run = launchFor(t, 'linux', 'arm')

  assert.equal(run.status, 1)
  assert.match(run.stderr, /Atlas has no build for linux-arm\./)

  assert.match(
    run.stderr,
    /Supported targets: darwin-arm64, darwin-x64, linux-x64\./,
  )
})

test('gives reinstall advice when the supported platform package is missing', (t) => {
  const run = launchFor(t, 'linux', 'x64')

  assert.equal(run.status, 1)
  assert.match(run.stderr, /Atlas could not find @mivernlabs\/atlas-linux-x64/)

  assert.match(
    run.stderr,
    /Reinstall @mivernlabs\/atlas without --omit=optional/,
  )

  assert.doesNotMatch(run.stderr, /npm\.pkg\.github\.com|read:packages/)
})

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
