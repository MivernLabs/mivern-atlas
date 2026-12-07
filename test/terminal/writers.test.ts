import { expect, test } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'

test('stderr bypasses Bun console color when color is forced in a pipe', () => {
  const terminal = new URL('../../src/terminal/index.ts', import.meta.url)

  const options = {
    env: childEnvironment({ FORCE_COLOR: '1', NO_COLOR: undefined }),
    stdout: 'pipe',
    stderr: 'pipe',
  } as const

  const baseline = Bun.spawnSync(
    [process.execPath, '-e', 'console.log("status"); console.error("warning")'],
    options,
  )

  const wrapped = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { writeStdoutLine, writeStderrLine } from ${JSON.stringify(terminal.href)};
       writeStdoutLine("status"); writeStderrLine("warning")`,
    ],
    options,
  )

  expect(baseline.exitCode).toBe(0)
  expect(wrapped.exitCode).toBe(0)
  expect(wrapped.stdout).toEqual(baseline.stdout)
  expect(wrapped.stderr.toString()).toBe('warning\n')
})

test('stdout uses the current console method and stderr writes directly', () => {
  const terminal = new URL('../../src/terminal/index.ts', import.meta.url)

  const result = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { writeStdoutLine, writeStderrLine } from ${JSON.stringify(terminal.href)};
     const { log, error } = console;
     console.log = (text) => log("log: " + text);
     console.error = (text) => error("error: " + text);
     writeStdoutLine("status"); writeStderrLine("warning");`,
    ],
    { env: childEnvironment({ NO_COLOR: '1', FORCE_COLOR: undefined }) },
  )

  expect(result.exitCode).toBe(0)
  expect(result.stdout.toString()).toBe('log: status\n')
  expect(result.stderr.toString()).toBe('warning\n')
})

test('writeStderr writes the given bytes without appending a newline', () => {
  const terminal = new URL('../../src/terminal/index.ts', import.meta.url)

  const result = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { writeStderr } from ${JSON.stringify(terminal.href)};
     writeStderr("warning");`,
    ],
    { env: childEnvironment({ FORCE_COLOR: '1', NO_COLOR: undefined }) },
  )

  expect(result.exitCode).toBe(0)
  expect(result.stdout.toString()).toBe('')
  expect(result.stderr.toString()).toBe('warning')
})
