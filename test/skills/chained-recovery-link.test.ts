import { join } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// ~/.claude led to ~/my-claude, and ~/my-claude/skills led to
// ~/.agents/skills, which held the copy. A personal Claude update stopped
// after it staged a file, and the user then pointed ~/.claude at another
// folder. The journal records only ~/.agents/skills/review-check, so it
// cannot show where ~/.claude led or whether ~/.claude changed. Pointing
// ~/.claude at ~/.agents would hide the user's Claude folder, so the
// message names neither the link nor a folder.
test('sync names no link above a chained host skill folder link', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  const claude = join(home, '.claude')
  const mine = join(home, 'my-claude')
  const agents = join(home, '.agents/skills')
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  mkdirSync(mine)
  mkdirSync(agents, { recursive: true })
  symlinkSync(agents, join(mine, 'skills'), 'dir')
  symlinkSync(mine, claude, 'dir')

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
    home,
  )

  mkdirSync(join(home, 'other'))
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(join(home, 'other'), claude, 'dir')

  const message = `Skill destination "${shownPath(join(claude, 'skills/review-check'))}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was. Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  for (const attempt of [
    run(cwd, 'sync', ...scope),
    run(cwd, 'sync', ...scope),
  ]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
  }

  expect(run(cwd, 'doctor', ...scope).stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  // The step: make ~/.claude lead to ~/my-claude again.
  renameSync(claude, join(home, 'other-link'))
  symlinkSync(mine, claude, 'dir')

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
})
