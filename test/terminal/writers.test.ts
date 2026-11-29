import { expect, test } from 'bun:test'

test('writers preserve Bun console bytes when color is forced in a pipe', () => {
  const terminal = new URL('../../src/terminal/index.ts', import.meta.url)

  const options = {
    env: { FORCE_COLOR: '1' },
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
  expect(wrapped.stderr).toEqual(baseline.stderr)
})
