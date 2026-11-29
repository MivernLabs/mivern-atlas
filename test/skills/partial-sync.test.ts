import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

// When a skill cannot sync, sync still writes guidance. It first reserves
// every path a skill copy or a pending journal holds, so a guidance file
// that leads into one stops the whole sync instead of writing into it.
// Personal guidance may lead through links, as a linked home does.
const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, instructions, interrupt } =
  skillsSupport

const other =
  '---\nname: other-check\ndescription: Another skill.\n---\n\nOther.\n'

function profile() {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  mkdirSync(join(cwd, 'other-check'))
  writeFileSync(join(cwd, 'other-check/SKILL.md'), other)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  const add = (name: string) =>
    expect(
      run(cwd, 'skill', 'add', `./${name}`, '--host', 'codex', ...scope).code,
    ).toBe(0)

  add('other-check')

  // The other skill loses its lock entry, so no skill syncs. Claude's
  // CLAUDE.md is a guidance destination.
  const failOther = () => {
    const lock = join(home, '.atlas/atlas.skills.lock.json')
    const locked = JSON.parse(readFileSync(lock, 'utf8'))
    delete locked.skills['other-check']
    writeFileSync(lock, JSON.stringify(locked))

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({ schema: 1, packs: {}, hosts: ['claude', 'codex'] }),
    )
  }

  const copy = join(home, '.agents/skills/review-check')
  const guidance = join(home, '.claude/CLAUDE.md')

  // Points CLAUDE.md at a skill file, as a user link can.
  const linkGuidance = (target: string) => {
    mkdirSync(join(home, '.claude'), { recursive: true })
    rmSync(guidance, { force: true })
    symlinkSync(target, guidance)
  }

  const expectStopped = (target: string) => {
    const sync = run(cwd, 'sync', ...scope)
    expect(readFileSync(target, 'utf8')).toBe(instructions)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain('Multiple planned destinations')
  }

  const options = `{ scope: "user", home: ${JSON.stringify(home)}, hosts: ["codex"] }`

  return {
    cwd,
    home,
    copy,
    add,
    options,
    failOther,
    linkGuidance,
    expectStopped,
  }
}

test('a failed skill sync keeps guidance out of a copy that a pending removal holds', () => {
  const { cwd, home, copy, add, failOther, linkGuidance, expectStopped } =
    profile()

  add('review-check')

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterWrite: () => process.exit(75) })`,
    home,
  )

  failOther()
  linkGuidance(join(copy, 'SKILL.md'))
  expectStopped(join(copy, 'SKILL.md'))
})

test('a failed skill sync keeps guidance out of a copy that a pending install published', () => {
  const { cwd, home, copy, options, failOther, linkGuidance, expectStopped } =
    profile()

  interrupt(
    cwd,
    `installSkill(process.cwd(), "./review-check", ${options}, undefined, {
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        if (to === ${JSON.stringify(copy)}) process.exit(75);
      },
    })`,
    home,
  )

  failOther()
  linkGuidance(join(copy, 'SKILL.md'))
  expectStopped(join(copy, 'SKILL.md'))
  expectStopped(join(copy, 'SKILL.md'))
})

// The host folder moved and a link took its place. The recorded route then
// leads through the link, and guidance that points at the moved folder
// reaches the copy by its physical path.
test('a failed skill sync keeps guidance out of a copy whose host folder moved behind a link', () => {
  const { home, add, failOther, linkGuidance, expectStopped } = profile()

  add('review-check')
  const moved = join(home, 'moved-skills')
  renameSync(join(home, '.agents/skills'), moved)
  symlinkSync(moved, join(home, '.agents/skills'), 'dir')
  failOther()
  const target = join(moved, 'review-check/SKILL.md')
  linkGuidance(target)
  expectStopped(target)
})
