import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { fileIdentity } from '../../src/files/index.ts'
import { installSkillLines } from '../../src/skills/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interrupt, instructions } = skillsSupport

const { success, successWithWarnings } = skillsSupport

const add = ['skill', 'add', './review-check', '--host', 'codex']

// Hooks that exit at the nth call of a publication hook.
const nth = (hook: string, count: number) =>
  `(() => { let n = 0; return { ${hook}: () => { if (++n === ${count}) process.exit(75) } } })()`

const options = '{ scope: "project", hosts: ["codex"] }'

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function staging(cwd: string) {
  return readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas'),
  )
}

function journals(cwd: string) {
  return readdirSync(join(cwd, '.atlas/skill-transactions'))
}

// A skill with a second file, so a kill can land between two staged files.
function twoFileSkill(cwd: string) {
  const source = localSkill(cwd)
  writeFileSync(join(source, 'extra.md'), 'Extra.\n')

  return source
}

// Kills skill add after the nth staged file: 1 is the first skill file and
// 3 is the marker of a two-file skill.
test.each([
  ['after the first staged file', 1],
  ['after the staged marker', 3],
])('an install killed %s is discarded on sync', (_, count) => {
  const cwd = fixture()
  twoFileSkill(cwd)
  success(cwd, 'init')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, ${nth('afterStagedFile', count)})`,
  )

  expect(journals(cwd)).toHaveLength(1)
  expect(staging(cwd)).toHaveLength(1)
  const sync = success(cwd, 'sync')
  expect(sync.stdout).toContain('Cleaned recorded skill staging')
  expect(journals(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)
  expect(success(cwd, ...add).stdout).toContain('install:')
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('an install that stops before staging keeps a folder that replaced its staging folder', async () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  const base = join(cwd, '.agents/skills')

  await expect(
    installSkillLines(
      cwd,
      './review-check',
      { scope: 'project', flags: '', hosts: ['codex'] },
      undefined,
      {
        afterStaging() {
          const [name] = staging(cwd)
          renameSync(join(base, name!), join(base, 'moved-staging'))
          mkdirSync(join(base, name!))
          throw new Error('Injected stop')
        },
      },
    ),
  ).rejects.toThrow('Injected stop')

  // The run never recorded the replacement, so it stays.
  expect(staging(cwd)).toHaveLength(1)
  expect(journals(cwd)).toEqual([])
})

// The user's folder, identical to the skill, that skill add adopts.
function adoptedFolder(cwd: string) {
  const folder = join(cwd, '.agents/skills/review-check')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), instructions)
  writeFileSync(join(folder, 'extra.md'), 'Extra.\n')

  return folder
}

test('an update of an adopted copy replaces its files inside the same folder', () => {
  const cwd = fixture()
  const source = twoFileSkill(cwd)
  const folder = adoptedFolder(cwd)
  success(cwd, 'init')
  expect(success(cwd, ...add).stdout).toContain('adopt:')
  const identity = fileIdentity(folder)
  const updated = instructions + '\nVersion two.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)
  writeFileSync(join(source, 'added.md'), 'Added.\n')
  renameSync(join(source, 'extra.md'), join(cwd, 'extra.md'))
  expect(success(cwd, ...add).stdout).toContain('update:')
  expect(fileIdentity(folder)).toBe(identity)
  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(updated)

  expect(readdirSync(folder).sort()).toEqual([
    '.atlas-skill.json',
    'SKILL.md',
    'added.md',
  ])

  expect(
    json(join(cwd, '.atlas/skill-installs.json')).skills['review-check'],
  ).toEqual([
    expect.objectContaining({
      destination: '.agents/skills/review-check',
      identity,
      adopted: true,
    }),
  ])

  expect(staging(cwd)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    'because it existed before Atlas adopted it.',
  )

  expect(readdirSync(folder).sort()).toEqual(['SKILL.md', 'added.md'])
})

test('an update refuses an adopted copy with an edited file and changes nothing', () => {
  const cwd = fixture()
  const source = twoFileSkill(cwd)
  const folder = adoptedFolder(cwd)
  success(cwd, 'init')
  success(cwd, ...add)
  writeFileSync(join(folder, 'extra.md'), 'Mine.\n')
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion two.\n')
  const result = run(cwd, ...add)
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('has local edits, so back it up before')
  expect(readFileSync(join(folder, 'extra.md'), 'utf8')).toBe('Mine.\n')
  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(staging(cwd)).toEqual([])
})

const cleaned = [
  'Would clean recorded skill staging',
  'Cleaned recorded skill staging',
] as const

const finished = [
  'Would finish interrupted in-place update of skill copy',
  'Finished interrupted in-place update of skill copy',
] as const

test.each([
  ['before it moves a file', 0, cleaned],
  ['after its first move', 1, finished],
  ['after it moves the last skill file', 2, finished],
])(
  'sync recovers an in-place update interrupted %s',
  (_, moves, [previewed, recovered]) => {
    const cwd = fixture()
    const source = twoFileSkill(cwd)
    const folder = adoptedFolder(cwd)
    success(cwd, 'init')
    success(cwd, ...add)
    const identity = fileIdentity(folder)
    const updated = instructions + '\nVersion two.\n'
    writeFileSync(join(source, 'SKILL.md'), updated)
    writeFileSync(join(source, 'extra.md'), 'Extra two.\n')

    const hook =
      moves === 0
        ? '() => process.exit(75)'
        : `undefined, ${nth('afterMove', moves)}`

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", ${options}, ${hook})`,
    )

    expect(journals(cwd)).toHaveLength(1)
    const preview = success(cwd, 'sync', '--dry-run')
    expect(preview.stdout).toContain(previewed)
    const sync = success(cwd, 'sync')
    expect(sync.stdout).toContain(recovered)
    expect(journals(cwd)).toEqual([])
    expect(staging(cwd)).toEqual([])
    expect(fileIdentity(folder)).toBe(identity)

    // skill add never saved the new pin, so sync keeps the copy at the
    // locked version, inside the same folder.
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(readFileSync(join(folder, 'extra.md'), 'utf8')).toBe('Extra.\n')
    expect(run(cwd, 'doctor').code).toBe(0)
    expect(success(cwd, ...add).stdout).toContain('update:')
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(updated)
    expect(fileIdentity(folder)).toBe(identity)
  },
)

test('in-place publication names the folder that replaced a parent during a busy move', async () => {
  const cwd = fixture()
  const source = twoFileSkill(cwd)
  const folder = adoptedFolder(cwd)
  success(cwd, 'init')
  expect(success(cwd, ...add).stdout).toContain('adopt:')
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  let calls = 0

  await expect(
    installSkillLines(
      cwd,
      './review-check',
      {
        scope: 'project',
        flags: '',
        hosts: ['codex'],
      },
      undefined,
      {
        platform: 'win32',
        rename(_, to) {
          calls++
          expect(to.startsWith(folder)).toBe(true)
          renameSync(folder, join(cwd, 'old-copy'))
          mkdirSync(folder)
          writeFileSync(join(folder, 'notes.md'), 'Mine.\n')
          throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        },
      },
    ),
  ).rejects.toThrow(
    `Skill folder ${folder.replaceAll('\\', '/')} changed during an in-place update`,
  )

  expect(calls).toBe(1)
  expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('Mine.\n')

  expect(readFileSync(join(cwd, 'old-copy', 'SKILL.md'), 'utf8')).toBe(
    instructions,
  )
})
