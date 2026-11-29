import { join } from 'node:path'
import {
  writeFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'

const { success, successWithWarnings, expectNoOutput } = skillsSupport
const { test, homeTest } = homesSupport

const { fixture, homeFixture, localSkill, run, instructions, interrupt } =
  skillsSupport

const empty = { schema: 1, skills: {} }

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function install(cwd: string, ...hosts: string[]) {
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', ...hostArgs(hosts))
}

function hostArgs(hosts: string[]) {
  return hosts.flatMap((host) => ['--host', host])
}

// A folder the user made, identical to the skill, that skill add adopts.
function userFolder(base: string) {
  const folder = join(base, 'review-check')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), instructions)

  return folder
}

function records(cwd: string) {
  return json(join(cwd, '.atlas/skill-installs.json')).skills['review-check']
}

const kept = (reason: string) =>
  `because ${reason}. Removed the .atlas-skill.json file that Atlas added to it.`

test('skill remove keeps a folder that Atlas adopted and removes only its ownership file', () => {
  const cwd = fixture()
  const adopted = userFolder(join(cwd, '.agents/skills'))
  localSkill(cwd)
  success(cwd, 'init')

  const added = success(
    cwd,
    ...[
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
    ],
  )

  expect(added.stdout).toContain('adopt:')

  expect(records(cwd)).toContainEqual(
    expect.objectContaining({
      requested: '.agents/skills/review-check',
      adopted: true,
    }),
  )

  // The marker keeps the 0.2.0 form. Only the install record says that
  // Atlas adopted the folder.
  expect(Object.keys(json(join(adopted, '.atlas-skill.json'))).sort()).toEqual([
    'sha256',
    'source',
  ])

  const preview = successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--dry-run',
  )

  expect(preview.stderr).toContain(
    'because it existed before Atlas adopted it. Would remove the .atlas-skill.json file that Atlas added to it.',
  )

  expect(readdirSync(adopted).sort()).toEqual(['.atlas-skill.json', 'SKILL.md'])

  const codex = successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--host',
    'codex',
  )

  expect(codex.stderr).toContain(kept('it existed before Atlas adopted it'))
  expect(readdirSync(adopted)).toEqual(['SKILL.md'])
  expect(readFileSync(join(adopted, 'SKILL.md'), 'utf8')).toBe(instructions)

  expect(existsSync(join(cwd, '.claude/skills/review-check/SKILL.md'))).toBe(
    true,
  )

  expect(run(cwd, 'sync').code).toBe(0)
  expect(run(cwd, 'doctor').code).toBe(0)

  // Atlas installed the claude copy, so the full removal deletes it.
  const removed = success(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stdout).toContain('Removed skill copy at')
  expect(existsSync(join(cwd, '.claude/skills/review-check'))).toBe(false)
  expect(readdirSync(adopted)).toEqual(['SKILL.md'])
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)
})

homeTest(
  "skill remove keeps a skill's source folder in a host skill directory",
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    const source = userFolder(join(home, '.claude/skills'))
    success(cwd, 'init', ...scope)

    const added = success(
      cwd,
      'skill',
      'add',
      source,
      '--host',
      'claude',
      ...scope,
    )

    expect(added.stdout).toContain('adopt:')

    const removed = successWithWarnings(
      cwd,
      'skill',
      'remove',
      'review-check',
      ...scope,
    )

    expect(removed.stderr).toContain(kept("it is the skill's source folder"))
    expect(readdirSync(source)).toEqual(['SKILL.md'])
    expect(readFileSync(join(source, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(json(join(home, '.atlas/atlas.skills.json'))).toEqual(empty)
  },
)

test('skill remove keeps a committed copy that a checkout without records adopted', () => {
  const cwd = fixture()
  install(cwd, 'codex')
  // A fresh clone has the committed copy and lock but no install records.
  rmSync(join(cwd, '.atlas/skill-installs.json'))
  success(cwd, 'sync')

  // Nothing on this machine shows that Atlas created the copy, so the
  // checkout records it as adopted, as Atlas 0.2.0 did.
  expect(records(cwd)).toEqual([expect.objectContaining({ adopted: true })])

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  const folder = join(cwd, '.agents/skills/review-check')

  expect(removed.stderr).toContain(
    `${kept('it existed before Atlas adopted it')}\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`,
  )

  expect(readdirSync(folder)).toEqual(['SKILL.md'])
})

test('skill remove keeps a copy whose install record says Atlas adopted it', () => {
  const cwd = fixture()
  install(cwd, 'codex')
  const path = join(cwd, '.atlas/skill-installs.json')
  const state = json(path)
  state.skills['review-check'][0].adopted = true
  writeFileSync(path, JSON.stringify(state))
  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stderr).toContain(kept('it existed before Atlas adopted it'))

  expect(readdirSync(join(cwd, '.agents/skills/review-check'))).toEqual([
    'SKILL.md',
  ])
})

test.each(['missing', 'stale'])(
  'skill remove with a %s lock entry removes the records and keeps every copy',
  (kind) => {
    const cwd = fixture()
    install(cwd, 'codex', 'claude')
    const path = join(cwd, 'atlas.skills.lock.json')
    const lock = json(path)

    if (kind === 'missing') delete lock.skills['review-check']
    else lock.skills['review-check'].selection = 'a'.repeat(64)

    writeFileSync(path, JSON.stringify(lock))

    const subset = run(
      cwd,
      'skill',
      'remove',
      'review-check',
      '--host',
      'codex',
    )

    expect(subset.code).toBe(1)

    expect(subset.stderr).toContain(
      'has a missing or stale lock entry. Run atlas skill remove review-check without --host',
    )

    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    for (const dir of ['.agents', '.claude']) {
      expect(removed.stderr).toContain(
        `${dir}/skills/review-check because Atlas could not verify its ownership.`,
      )

      expect(existsSync(join(cwd, dir, 'skills/review-check/SKILL.md'))).toBe(
        true,
      )
    }

    expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)
    expect(json(path)).toEqual(empty)
    expect(json(join(cwd, '.atlas/skill-installs.json'))).toEqual(empty)
    expect(run(cwd, 'sync').code).toBe(0)
  },
)

homeTest(
  'skill remove --host keeps a copy that a linked host folder shares',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    success(cwd, 'init', ...scope)
    const hosts = hostArgs(['codex', 'claude'])
    success(cwd, 'skill', 'add', './review-check', ...hosts, ...scope)
    renameSync(join(home, '.claude/skills'), join(home, 'previous-claude'))

    symlinkSync(
      join(home, '.agents/skills'),
      join(home, '.claude/skills'),
      'dir',
    )

    const removed = successWithWarnings(
      cwd,
      ...['skill', 'remove', 'review-check', '--host', 'codex', ...scope],
    )

    expect(removed.stderr).toContain('because other selected hosts read it.')
    expectNoOutput(removed, 'Removed skill copy')
    const shared = join(home, '.claude/skills/review-check/SKILL.md')
    expect(readFileSync(shared, 'utf8')).toBe(instructions)

    // Sync for the remaining host keeps the shared copy too.
    expect(run(cwd, 'sync', ...scope).code).toBe(0)
    expect(readFileSync(shared, 'utf8')).toBe(instructions)
    expect(run(cwd, 'doctor', ...scope).code).toBe(0)
  },
)

test('skill remove after an interrupted adoption points to skill add', () => {
  const cwd = fixture()
  const adopted = userFolder(join(cwd, '.agents/skills'))
  localSkill(cwd)
  success(cwd, 'init')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterAdopt: () => process.exit(75) })',
  )

  for (const args of [[], ['sync']]) {
    if (args.length) success(cwd, ...args)

    const result = run(cwd, 'skill', 'remove', 'review-check')
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      'Rerun atlas skill add with the same source and hosts to finish it',
    )

    expect(result.stderr).not.toContain('Run atlas sync')
  }

  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stderr).toContain(kept('it existed before Atlas adopted it'))
  expect(readdirSync(adopted)).toEqual(['SKILL.md'])
})
