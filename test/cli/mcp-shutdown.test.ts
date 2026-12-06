import { afterEach, expect, test } from 'bun:test'
import { cli, fixture, removeFixtures } from '../support/cli.ts'
import { childEnvironment } from '../support/child-environment.ts'

afterEach(removeFixtures)

const shutdowns = [
  { signal: undefined, code: 0 },
  ...(process.platform === 'win32'
    ? []
    : ([
        { signal: 'SIGINT', code: 130 },
        { signal: 'SIGTERM', code: 143 },
        { signal: 'SIGHUP', code: 129 },
      ] as const)),
]

for (const { signal, code } of shutdowns) {
  test(`mcp serve exits with ${code} on ${signal ?? 'stdin EOF'}`, async () => {
    const cwd = fixture()

    const env = childEnvironment({
      HOME: cwd,
      USERPROFILE: cwd,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
    })

    const child = Bun.spawn([process.execPath, cli, 'mcp', 'serve'], {
      cwd,
      env,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 4000,
    })

    const stdout = child.stdout.getReader()

    try {
      child.stdin.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'atlas-test', version: '1.0.0' },
          },
        }) + '\n',
      )

      child.stdin.flush()

      expect(new TextDecoder().decode((await stdout.read()).value)).toContain(
        '"serverInfo"',
      )

      if (signal === undefined) await child.stdin.end()
      else child.kill(signal)

      expect(await child.exited).toBe(code)
      expect(await new Response(child.stderr).text()).toBe('')
    } finally {
      stdout.releaseLock()

      if (child.exitCode === null) child.kill()

      await child.exited
    }
  })
}
