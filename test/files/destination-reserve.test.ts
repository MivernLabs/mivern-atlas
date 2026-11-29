import { join } from 'node:path'
import { expect } from 'bun:test'
import { DestinationPlan, UnsafeDestination } from '../../src/files/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

// Sync reserves the paths of skill copies after a skill plan failed. A path
// that the failed plan already planned stays as it is, but a guidance
// destination at the same path is a collision.
test('reserve refuses a path that guidance planned before the checkpoint', () => {
  const root = directory('atlas-reserve-')
  const copy = join(root, '.agents/skills/review-check')
  const plan = new DestinationPlan(root)
  plan.add(copy, copy)
  const checkpoint = plan.checkpoint()

  expect(() => plan.reserve(copy, checkpoint)).toThrow(UnsafeDestination)
})

test('reserve keeps a path that the skill plan planned after the checkpoint', () => {
  const root = directory('atlas-reserve-')
  const copy = join(root, '.agents/skills/review-check')
  const plan = new DestinationPlan(root)
  plan.add(join(root, 'AGENTS.md'), join(root, 'AGENTS.md'))
  const checkpoint = plan.checkpoint()
  plan.add(copy, copy)

  expect(() => plan.reserve(copy, checkpoint)).not.toThrow()
  expect(() => plan.reserve(copy, checkpoint)).not.toThrow()

  expect(() => plan.reserve(join(copy, 'SKILL.md'), checkpoint)).toThrow(
    UnsafeDestination,
  )
})
