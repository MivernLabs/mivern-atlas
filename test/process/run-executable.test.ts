import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { fixture, removeFixtures } from '../support/cli.ts'

afterEach(removeFixtures)

test('resolves a missing executable when spawn emits an error without close', () => {
  const cwd = fixture()
  const runner = import.meta.resolve('../../src/process/index.ts')

  const result = Bun.spawnSync(
    [
      process.execPath,
      '--eval',
      `
        import * as processes from 'node:child_process'
        import { mock } from 'bun:test'

        const { spawn } = processes
        mock.module('node:child_process', () => ({
          ...processes,
          spawn(...args) {
            const child = spawn(...args)
            const emit = child.emit
            child.emit = (event, ...values) =>
              event === 'close' ? false : emit.call(child, event, ...values)
            return child
          },
        }))

        const { runExecutable } = await import(${JSON.stringify(runner)})
        const outcome = await runExecutable({
          command: ${JSON.stringify(join(cwd, 'missing-executable'))},
          cwd: process.cwd(),
          args: [],
          env: process.env,
          signal: AbortSignal.timeout(1_000),
          maxBuffer: 1_024,
        })
        console.log(JSON.stringify(outcome))
      `,
    ],
    {
      cwd,
      env: { HOME: cwd, USERPROFILE: cwd, SystemRoot: process.env.SystemRoot },
      timeout: 3_000,
    },
  )

  expect(result.exitCode).toBe(0)
  expect(JSON.parse(result.stdout.toString())).toEqual({ kind: 'failed' })
})
