import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { fixture, removeFixtures } from '../support/cli.ts'

afterEach(removeFixtures)

test.each([
  {
    name: 'resolves a missing executable when spawn emits an error without close',
    missing: true,
  },
  {
    name: 'waits for close when a running child emits an error',
    missing: false,
  },
])('$name', ({ missing }) => {
  const cwd = fixture()
  const runner = import.meta.resolve('../../src/process/index.ts')
  const command = missing ? join(cwd, 'missing-executable') : process.execPath
  const args = missing ? [] : ['--eval', 'setTimeout(() => {}, 2_000)']

  const result = Bun.spawnSync(
    [
      process.execPath,
      '--eval',
      `
        import * as processes from 'node:child_process'
        import { mock } from 'bun:test'

        const { spawn } = processes
        let closed = false
        mock.module('node:child_process', () => ({
          ...processes,
          spawn(...args) {
            const child = spawn(...args)
            const emit = child.emit
            child.emit = (event, ...values) => {
              if (event !== 'close') return emit.call(child, event, ...values)
              if (child.pid === undefined) return false

              setImmediate(() => {
                closed = true
                emit.call(child, event, ...values)
              })
              return true
            }
            if (child.pid !== undefined)
              process.nextTick(() => child.emit('error', new Error('Child error')))
            return child
          },
        }))

        const { runExecutable } = await import(${JSON.stringify(runner)})
        const outcome = await runExecutable({
          command: ${JSON.stringify(command)},
          cwd: process.cwd(),
          args: ${JSON.stringify(args)},
          env: process.env,
          signal: AbortSignal.timeout(1_000),
          maxBuffer: 1_024,
        })
        console.log(JSON.stringify({ outcome, closed }))
      `,
    ],
    {
      cwd,
      env: { HOME: cwd, USERPROFILE: cwd, SystemRoot: process.env.SystemRoot },
      timeout: 3_000,
    },
  )

  expect(result.exitCode).toBe(0)

  expect(JSON.parse(result.stdout.toString())).toEqual({
    outcome: { kind: 'failed' },
    closed: !missing,
  })
})
