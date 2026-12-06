import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../src/files/index.ts'
import { deleteCommand } from '../../src/git/index.ts'
import { checkoutCommands } from '../support/checkout.ts'
import { test } from '../support/homes.ts'
import { fixture, put } from '../support/personal-profile.ts'

const skill =
  '---\nname: checkout\ndescription: Fixture.\n---\n\nPinned contents.\n'

const crlf = skill.replaceAll('\n', '\r\n')
const headline = 'Skill "checkout" differs from its lock only in line endings.'
const codex = '.agents/skills/checkout'
const claude = '.claude/skills/checkout'

function installCheckout(hosts: readonly string[]) {
  const root = fixture()
  const { run, success } = checkoutCommands()
  const source = join(root, 'source/SKILL.md')

  put(source, skill)
  success(root, 'init')

  success(
    root,
    'skill',
    'add',
    './source',
    ...hosts.flatMap((host) => ['--host', host]),
  )

  return { root, run, source }
}

test.each(['ordinary sync', 'a held write lock'])(
  'doctor reports both CRLF copies of one skill with %s',
  (scenario) => {
    const { root, run } = installCheckout(['codex', 'claude'])
    writeFileSync(join(root, codex, 'SKILL.md'), crlf)
    writeFileSync(join(root, claude, 'SKILL.md'), crlf)

    const sync = run(root, 'sync')
    expect(sync.code).toBe(1)

    expect(sync.output).toContain(
      `Atlas found the difference in the installed copy at ${codex}.`,
    )

    expect(sync.output).not.toContain(
      `Atlas found the difference in the installed copy at ${claude}.`,
    )

    const lock =
      scenario === 'a held write lock'
        ? takeLock(
            join(root, '.atlas/.write-lock'),
            () => new Error('Unexpected fixture lock'),
          )
        : undefined

    try {
      const json = run(root, 'doctor', '--json')
      expect(json.code).toBe(1)
      const rows = JSON.parse(json.output)

      for (const [index, copy] of [codex, claude].entries()) {
        expect(rows).toContainEqual(
          expect.objectContaining({
            file: `${copy}/SKILL.md`,
            level: index === 0 && lock === undefined ? 'fail' : 'warn',
            message: expect.stringContaining(headline),
            why: `Atlas found the difference in the installed copy at ${copy}.`,
            next: [
              expect.stringMatching(/\brm -r\b|\bRemove-Item\b/),
              'Then run atlas sync.',
            ],
          }),
        )
      }

      const text = run(root, 'doctor')
      expect(text.code).toBe(1)

      for (const copy of [codex, claude]) {
        expect(text.output).toContain(`${copy}/SKILL.md`)

        expect(text.output).toContain(
          `Atlas found the difference in the installed copy at ${copy}.`,
        )
      }
    } finally {
      lock?.release()
    }
  },
)

test('doctor reports a CRLF source and copy of the same skill', () => {
  const { root, run, source } = installCheckout(['codex'])
  writeFileSync(source, crlf)
  writeFileSync(join(root, codex, 'SKILL.md'), crlf)
  rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

  const sync = run(root, 'sync')
  expect(sync.code).toBe(1)

  expect(sync.output).toContain(
    'Atlas found the difference in the source at source.',
  )

  expect(sync.output).not.toContain('difference in the installed copy')

  const json = run(root, 'doctor', '--json')
  expect(json.code).toBe(1)
  const rows = JSON.parse(json.output)

  expect(rows).toContainEqual(
    expect.objectContaining({
      file: 'atlas.skills.json',
      level: 'fail',
      message: headline,
      why: 'Atlas found the difference in the source at source.',
    }),
  )

  expect(rows).toContainEqual(
    expect.objectContaining({
      file: `${codex}/SKILL.md`,
      level: 'warn',
      message: expect.stringContaining(headline),
      why: `Atlas found the difference in the installed copy at ${codex}.`,
    }),
  )

  const doctor = run(root, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.output).toContain(
    'Atlas found the difference in the source at source.',
  )

  expect(doctor.output).toContain(
    `Atlas found the difference in the installed copy at ${codex}.`,
  )
})

test('doctor indents each line of the copy delete step and leaves the command on its own line', () => {
  const { root, run } = installCheckout(['codex'])
  const path = join(root, codex, 'SKILL.md')
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('\n', '\r\n'))

  const result = run(root, 'doctor')
  expect(result.code).toBe(1)
  const lines = result.output.split('\n')

  const first = lines.findIndex((line) =>
    line.includes('After you delete the copy'),
  )

  const column = lines[first]?.indexOf('After you delete the copy') ?? -1
  expect(column).toBeGreaterThan(0)
  const indent = ' '.repeat(column)

  expect(lines[first + 1]).toBe(`${indent}To delete the copy, run:`)
  expect(lines[first + 2]?.slice(0, column + 2)).toBe(`${indent}  `)

  expect(deleteCommand(join(root, codex), { root })).toMatchObject({
    kind: 'folder',
    command: lines[first + 2]?.trim(),
  })

  expect(lines[first + 3]).toContain('Then run atlas sync.')
})
