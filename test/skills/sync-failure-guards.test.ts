import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { prepareSkillSync } from '../../src/skills/index.ts'
import { DestinationPlan, UnsafeDestination } from '../../src/files/index.ts'
import { withGithubSignal } from '../../src/github/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, success } = skillsSupport

// A skill plan that collides with a planned guidance path stops the whole
// command. It never counts as a skill failure that lets guidance through.
test('an unsafe skill destination is not a skill failure', async () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const prepared = await prepareSkillSync(cwd, { scope: 'project', flags: '' })
  const copy = join(cwd, '.agents/skills/review-check')
  const destinations = new DestinationPlan(cwd)
  destinations.add(copy, copy)

  expect(() => prepared.validate(destinations)).toThrow(UnsafeDestination)
})

// Ctrl+C while sync loads skills ends the command. The abort never counts
// as one skill's load failure, so no guidance follows it.
test('an interrupt during skill loading ends sync', async () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  writeFileSync(
    join(cwd, 'atlas.skills.lock.json'),
    '{"schema":1,"skills":{}}\n',
  )

  const controller = new AbortController()
  controller.abort()

  await expect(
    withGithubSignal(controller.signal, () =>
      prepareSkillSync(cwd, { scope: 'project', flags: '' }),
    ),
  ).rejects.toBe(controller.signal.reason)
})
