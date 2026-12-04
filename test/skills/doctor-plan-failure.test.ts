import { expect, spyOn, test } from 'bun:test'
import { createProject, doctorProject } from '../../src/project/index.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'
import { planFailure } from '../../src/skills/doctor-plan-failure.ts'
import { planRoute } from '../../src/skills/route-plan-error.ts'

const requested = '/project/.agents/skills/review-check'

// Only label is read on these paths.
const options = {
  label: (file: string) => file,
} as Parameters<typeof planFailure>[1]

function routeFailure(error: unknown): unknown {
  try {
    planRoute(requested, () => {
      throw error
    })
  } catch (wrapped) {
    return wrapped
  }
}

test('doctor rethrows a programming error that route planning wrapped', () => {
  const bug = new TypeError('Cannot read properties of undefined')

  expect(() => planFailure(routeFailure(bug), options)).toThrow(bug)
})

test('doctor reports another route planning failure as the target sync stops on', () => {
  const plan = planFailure(routeFailure(new Error('Cannot plan.')), options)

  expect(plan.targetStop).toEqual({
    requested,
    file: requested,
    message: 'Cannot plan.',
  })
})

// A programming error in sync's planning step reaches the doctor command,
// which reports it as a crash, as sync does.
homesSupport.test(
  'doctor rethrows a programming error from skill planning',
  async () => {
    const cwd = skillsSupport.fixture()
    skillsSupport.localSkill(cwd)
    skillsSupport.success(cwd, 'init')

    skillsSupport.success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
    )

    const bug = new TypeError('Cannot read properties of undefined')
    const read = SkillState.prototype.read

    const spy = spyOn(SkillState.prototype, 'read').mockImplementation(
      function (this: SkillState) {
        if (new Error().stack?.includes('prepareSkillSync')) throw bug

        return read.call(this)
      },
    )

    try {
      await expect(doctorProject(createProject(cwd))).rejects.toBe(bug)
    } finally {
      spy.mockRestore()
    }
  },
)

// A programming error while doctor reads atlas.lock.json reaches the doctor
// command instead of a line about atlas.json.
homesSupport.test(
  'doctor rethrows a programming error from the lock read',
  async () => {
    const cwd = skillsSupport.fixture()
    skillsSupport.success(cwd, 'init')

    const bug = new TypeError('Cannot read properties of undefined')
    const parse = JSON.parse

    const spy = spyOn(JSON, 'parse').mockImplementation(
      (text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
        // Parsing succeeds. Validating the parsed lock hits the bug.
        if (new Error().stack?.includes('readDoctorLock'))
          return new Proxy(
            {},
            {
              get: () => {
                throw bug
              },
            },
          )

        return parse(text, reviver)
      },
    )

    try {
      await expect(doctorProject(createProject(cwd))).rejects.toBe(bug)
    } finally {
      spy.mockRestore()
    }
  },
)
