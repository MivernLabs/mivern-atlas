import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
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

test.skipIf(process.platform === 'win32')(
  'Ctrl+C cancels a real fetch and releases a child process write lock',
  async () => {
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
        env: {
          ...process.env,
          GH_TOKEN: '',
          GITHUB_TOKEN: '',
          NO_PROXY: '127.0.0.1',
        },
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
      child.kill('SIGINT')
      expect(await child.exited).toBe(130)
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
