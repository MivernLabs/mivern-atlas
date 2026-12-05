import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from './child-environment.ts'
import * as cliSupport from './cli.ts'

const { cli, fixture } = cliSupport
export const instructions = (path: string) => ({ kind: 'instructions', path })
export const skill = (path: string) => ({ kind: 'skill', path })
export const skillText =
  '---\nname: review\ndescription: Review changes.\n---\n'

export function save(
  cwd: string,
  path: string,
  contents: string | Uint8Array,
): void {
  const file = join(cwd, path)

  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, contents)
}

export function descriptor(
  cwd: string,
  path: string,
  fields: object = {},
): void {
  save(
    cwd,
    path,
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [instructions('rules.md'), skill('skills/review')],
      ...fields,
    }),
  )
}

export function run(cwd: string, ...args: string[]) {
  const home = fixture()

  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({
      HOME: home,
      USERPROFILE: home,
      NO_COLOR: '1',
      TERM: 'xterm-256color',
    }),
  })

  expect(readdirSync(home)).not.toContain('.atlas')

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}
