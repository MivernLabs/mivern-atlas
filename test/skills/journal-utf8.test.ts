import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, instructions, interrupt, localSkill, run } = skillsSupport

test.each([
  ['sync', ['sync']],
  ['skill add', ['skill', 'add', './review-check', '--host', 'codex']],
  ['skill remove', ['skill', 'remove', 'review-check']],
] as const)(
  'atlas %s keeps an install journal with an invalid UTF-8 identity',
  (_, args) => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
    )

    const journals = join(cwd, '.atlas/skill-transactions')
    const names = readdirSync(journals)
    expect(names).toHaveLength(1)
    const file = join(journals, names[0]!)
    const journal = JSON.parse(readFileSync(file, 'utf8'))
    expect(typeof journal.identity).toBe('string')

    const bytes = Buffer.concat([
      Buffer.from(
        JSON.stringify({ ...journal, identity: undefined }).slice(0, -1) +
          ',"identity":"ab',
      ),
      Buffer.from([0xff, 0xfe]),
      Buffer.from('cd"}'),
    ])

    writeFileSync(file, bytes)

    const result = run(cwd, ...args)

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `Cannot verify skill transaction record ${portablePath(file)}. Inspect it before running Atlas.`,
    )

    expect(readFileSync(file)).toEqual(bytes)
  },
)
