import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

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

// A project that installed council 1.0.0 from skills/council for Claude,
// then took a lock for 1.1.0, whose skill lives at skills-1.1.0/council, from
// another checkout. The Claude copy and its install record stay at 1.0.0.
function movedProject() {
  const cwd = fixture()
  const pack = join(cwd, 'packs/council')

  const version = (number: string, folder: string) => {
    mkdirSync(join(pack, folder, 'council'), { recursive: true })

    writeFileSync(
      join(pack, `${number}.json`),
      JSON.stringify({
        schema: 1,
        name: 'council',
        version: number,
        resources: [{ kind: 'skill', path: `${folder}/council` }],
      }),
    )

    writeFileSync(join(pack, folder, 'council/SKILL.md'), skillText(number))
  }

  version('1.0.0', 'skills')
  success(cwd, 'init')
  const manifest = join(cwd, 'atlas.json')

  writeFileSync(
    manifest,
    JSON.stringify({
      ...JSON.parse(readFileSync(manifest, 'utf8')),
      sources: { team: './packs' },
    }),
  )

  success(cwd, 'skill', 'add', 'team/council@1.0.0', '--host', 'claude')
  version('1.1.0', 'skills-1.1.0')
  const copy = join(cwd, '.claude/skills/council')
  const installs = join(cwd, '.atlas/skill-installs.json')
  const aside = join(cwd, 'aside')
  mkdirSync(aside)
  renameSync(copy, join(aside, 'copy'))
  renameSync(installs, join(aside, 'installs.json'))
  success(cwd, 'skill', 'add', 'team/council@1.1.0', '--host', 'claude')
  rmSync(copy, { recursive: true })
  renameSync(join(aside, 'copy'), copy)
  renameSync(join(aside, 'installs.json'), installs)

  return { cwd, copy }
}

// Only an update reads the earlier version's source. Sync's retirement and
// skill remove compare a copy with the pin the lock holds now, so a copy of
// the earlier version stays, with the command that deletes it.
test('sync retirement keeps a copy of an earlier version whose folder moved', () => {
  const { cwd, copy } = movedProject()
  const selections = join(cwd, 'atlas.skills.json')
  const selected = JSON.parse(readFileSync(selections, 'utf8'))
  selected.skills.council.hosts = ['codex']
  writeFileSync(selections, JSON.stringify(selected))

  expect(success(cwd, 'sync')).toContain(
    `Left obsolete skill copy at ${shownPath(copy)} because it has local edits or its ownership could not be verified.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
  )

  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(skillText('1.0.0'))
})

test('skill remove keeps a copy of an earlier version whose folder moved', () => {
  const { cwd, copy } = movedProject()

  expect(success(cwd, 'skill', 'remove', 'council')).toContain(
    `Kept skill copy at ${shownPath(copy)} because Atlas could not verify its ownership. Left its .atlas-skill.json file because it differs from the file Atlas writes.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
  )

  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(skillText('1.0.0'))
})
