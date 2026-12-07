import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'bun:test'
import {
  childEnvironment,
  githubFixtureEnvironment,
} from '../support/child-environment.ts'
import { withInterrupt } from '../../src/cli/interrupt.ts'
import { cli, fixture, removeFixtures, run } from '../support/cli.ts'

afterEach(removeFixtures)

test('SIGINT aborts the command and sets exit code 130 after cleanup', async () => {
  const previousExitCode = process.exitCode
  const previousListeners = process.listenerCount('SIGINT')
  let cleaned = false
  let reported = false

  try {
    await withInterrupt(
      async (signal) => {
        process.emit('SIGINT')

        try {
          signal.throwIfAborted()
        } finally {
          cleaned = true
        }
      },
      () => {
        reported = true
      },
    )

    expect(cleaned).toBe(true)
    expect(reported).toBe(false)
    expect(process.exitCode).toBe(130)
    expect(process.listenerCount('SIGINT')).toBe(previousListeners)
  } finally {
    process.exitCode = previousExitCode ?? 0
  }
})

test('reports an error that follows Ctrl+C unless it is the abort itself', async () => {
  const previousExitCode = process.exitCode
  const reported: unknown[] = []

  const denied = Object.assign(new Error('EACCES: permission denied'), {
    code: 'EACCES',
  })

  try {
    for (const failure of ['abort', 'wrapped abort', 'denied'] as const) {
      await withInterrupt(
        async (signal) => {
          process.emit('SIGINT')

          if (failure === 'denied') throw denied
          if (failure === 'abort') signal.throwIfAborted()

          throw new Error('Could not finish.', { cause: signal.reason })
        },
        (error) => reported.push(error),
      )

      expect(process.exitCode).toBe(130)
    }

    expect(reported).toEqual([denied])
  } finally {
    process.exitCode = previousExitCode ?? 0
  }
})

// Bun dispatches a signal that arrives during synchronous work on a later turn
// of the event loop. The child sends it to itself during a busy write and
// never awaits, so the signal is still queued when the command settles.
for (const [signal, code] of [
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  test.skipIf(process.platform === 'win32')(
    `${signal} during a synchronous write exits with ${code} after the write`,
    () => {
      const cwd = fixture()
      const script = join(cwd, 'sync-write.ts')

      const interrupt = fileURLToPath(
        new URL('../../src/cli/interrupt.ts', import.meta.url),
      )

      writeFileSync(
        script,
        `
    import { withInterrupt } from ${JSON.stringify(interrupt)}

    await withInterrupt(
      async () => {
        process.kill(process.pid, ${JSON.stringify(signal)})
        const until = Date.now() + 50
        while (Date.now() < until) {}
        process.stdout.write('write finished\\n')
      },
      () => {
        process.exitCode = 1
      },
    )
  `,
      )

      const child = Bun.spawnSync([process.execPath, script], {
        env: childEnvironment({}),
        cwd,
      })

      expect(child.stdout.toString()).toBe('write finished\n')
      expect(child.exitCode).toBe(code)
    },
  )
}

test.skipIf(process.platform === 'win32').each([
  ['SIGINT', 130],
  ['SIGHUP', 129],
] as const)(
  '%s cancels a real fetch and releases a child process write lock',
  async (signal, code) => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)
    const lock = join(cwd, '.atlas/.write-lock')
    const preload = join(cwd, 'redirect-fetch.ts')

    const { promise: started, resolve: requestStarted } =
      Promise.withResolvers<void>()

    const { promise: completed, resolve: completeRequest } =
      Promise.withResolvers<Response>()

    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        requestStarted()

        return completed
      },
    })

    writeFileSync(
      preload,
      `
    const realFetch = globalThis.fetch
    globalThis.fetch = (_url, options) => realFetch(${JSON.stringify(server.url.href)}, options)
      .catch(error => {
        if (options.signal.aborted) process.stdout.write('fetch aborted\\n')
        throw error
      })
  `,
    )

    const child = Bun.spawn(
      [
        process.execPath,
        '--preload',
        preload,
        cli,
        'source',
        'add',
        'team',
        'https://github.com/example/catalog',
        '--ref',
        'refs/heads/main',
      ],
      {
        cwd,
        env: githubFixtureEnvironment(fixture(), { NO_PROXY: '127.0.0.1' }),
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )

    try {
      await Promise.race([
        started,
        child.exited.then((status) => {
          throw new Error(`Atlas exited early with code ${status}.`)
        }),
        Bun.sleep(3000).then(() => {
          throw new Error('The GitHub request did not start.')
        }),
      ])

      expect(existsSync(lock)).toBe(true)
      child.kill(signal)
      expect(await child.exited).toBe(code)
      expect(await new Response(child.stdout).text()).toBe('fetch aborted\n')
      expect(await new Response(child.stderr).text()).toBe('')
      expect(existsSync(lock)).toBe(false)
    } finally {
      completeRequest(new Response('{}'))

      if (child.exitCode === null) child.kill()

      await child.exited
      await server.stop(true)
    }
  },
  10000,
)
