import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { fileIdentity } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, run } = skillsSupport

const skillText = (version: string) =>
  `---\nname: council\ndescription: Council ${version}.\n---\n\nCouncil ${version} body.\n`

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

// A project whose Claude folder already held the council 1.0.0 skill, with
// notes.md, before Atlas adopted it. Version 1.1.0 drops notes.md and keeps
// the skill at skills/council or moves it to skills-1.1.0/council. The lock
// for 1.1.0 comes from another checkout, and sync then updates the copy.
function adoptedUpdate(moved: boolean) {
  const cwd = fixture()
  const pack = join(cwd, 'packs/council')

  const version = (number: string, folder: string, files: string[]) => {
    const skill = join(pack, folder, 'council')
    rmSync(skill, { recursive: true, force: true })
    mkdirSync(skill, { recursive: true })
    writeFileSync(join(skill, 'SKILL.md'), skillText(number))

    for (const file of files) writeFileSync(join(skill, file), `${file}\n`)

    writeFileSync(
      join(pack, `${number}.json`),
      JSON.stringify({
        schema: 1,
        name: 'council',
        version: number,
        resources: [{ kind: 'skill', path: `${folder}/council` }],
      }),
    )
  }

  version('1.0.0', 'skills', ['notes.md'])
  success(cwd, 'init')
  const manifest = join(cwd, 'atlas.json')

  writeFileSync(
    manifest,
    JSON.stringify({
      ...JSON.parse(readFileSync(manifest, 'utf8')),
      sources: { team: './packs' },
    }),
  )

  const copy = join(cwd, '.claude/skills/council')
  mkdirSync(join(cwd, '.claude/skills'), { recursive: true })
  cpSync(join(pack, 'skills/council'), copy, { recursive: true })

  expect(
    success(cwd, 'skill', 'add', 'team/council@1.0.0', '--host', 'claude'),
  ).toContain('adopt:')

  const identity = fileIdentity(copy)
  version('1.1.0', moved ? 'skills-1.1.0' : 'skills', [])

  const installs = join(cwd, '.atlas/skill-installs.json')
  const aside = join(cwd, 'aside')
  mkdirSync(aside)
  renameSync(copy, join(aside, 'copy'))
  renameSync(installs, join(aside, 'installs.json'))
  success(cwd, 'skill', 'add', 'team/council@1.1.0', '--host', 'claude')
  rmSync(copy, { recursive: true })
  renameSync(join(aside, 'copy'), copy)
  renameSync(join(aside, 'installs.json'), installs)

  return { cwd, copy, identity, installs }
}

// An adopted copy updates inside its folder. The update deletes the files
// that the old pin held and the new version drops, here notes.md, and keeps
// the folder and its adoption record. A skill folder that moved between the
// versions changes nothing about that.
test.each([
  ['kept', false],
  ['moved', true],
])(
  'sync updates an adopted copy in place when the skill folder is %s',
  (_, moved) => {
    const { cwd, copy, identity, installs } = adoptedUpdate(moved)

    expect(success(cwd, 'sync')).toContain('update:')

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(
      skillText('1.1.0'),
    )

    expect(existsSync(join(copy, 'notes.md'))).toBe(false)
    expect(fileIdentity(copy)).toBe(identity)

    expect(
      JSON.parse(readFileSync(installs, 'utf8')).skills.council[0].adopted,
    ).toBe(true)
  },
)

// A file the old pin did not hold makes the copy differ from the pin, so
// neither path updates it, and both keep the file.
test.each([
  ['kept', false],
  ['moved', true],
])(
  'sync keeps an adopted copy with a file of the user when the skill folder is %s',
  (_, moved) => {
    const { cwd, copy } = adoptedUpdate(moved)
    writeFileSync(join(copy, 'mine.md'), 'Mine.\n')

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)

    expect(sync.stderr).toContain(
      'has local edits, so back it up before reinstalling.',
    )

    expect(readFileSync(join(copy, 'mine.md'), 'utf8')).toBe('Mine.\n')
    expect(readFileSync(join(copy, 'notes.md'), 'utf8')).toBe('notes.md\n')

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(
      skillText('1.0.0'),
    )
  },
)
