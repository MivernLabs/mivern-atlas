import { join } from 'node:path'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { createProject, syncProject } from '../../src/project/index.ts'
import { renderLines } from '../../src/output/index.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, success, selectProjectHosts, instructions } =
  skillsSupport

// A skill step that fails after Atlas wrote guidance leaves its journal. The
// report says that guidance is written and gives the sync that finishes the
// skill work, and that sync completes it.
test('sync reports a failed skill step after it wrote guidance', async () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  for (const name of ['a.md', 'b.md', 'c.md'])
    writeFileSync(join(source, name), `${name}\n`)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])
  writeFileSync(join(cwd, '.atlas/rules/project.md'), '# A new project rule\n')

  const report = await syncProject({
    ...createProject(cwd),
    afterSkillRemove: () => {
      throw new Error('The disk stopped the skill step.')
    },
  })

  const { next } = terminalSymbols()

  expect(report.failure?.[0]).toMatchObject({ tone: 'error' })

  expect(renderLines(report.failure ?? [])).toBe(
    [
      'The disk stopped the skill step.',
      '  Atlas wrote the guidance.',
      `  ${next} Run atlas sync.`,
    ].join('\n'),
  )

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    '# A new project rule',
  )

  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toHaveLength(1)

  const rerun = success(cwd, 'sync')

  expect(rerun.stdout).toContain(
    'Finished interrupted removal of skill copy at',
  )

  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})
