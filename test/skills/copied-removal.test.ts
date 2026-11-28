import { join } from 'node:path'
import { cpSync, existsSync, readdirSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

// A project or profile copied while a removal journal waits for recovery
// carries the journal and its staging folder. The copied folder is not the
// one this machine created, so recovery drops the journal and leaves the
// copied folder unless it is empty. The next command then runs normally.
const { test, directory } = homesSupport
const { fixture, homeFixture, localSkill, run, interrupt } = skillsSupport

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

function stagingFolders(home: string) {
  const base = join(home, '.agents/skills')

  return existsSync(base)
    ? readdirSync(base).filter((name) => name.startsWith('.atlas-staging-'))
    : []
}

test.each([
  ['project', false, 'afterWrite'],
  ['project', false, 'afterRemove'],
  ['personal profile', true, 'afterWrite'],
  ['personal profile', true, 'afterRemove'],
])(
  'a copied %s with a pending removal journal runs normally (user: %s, %s)',
  (_, user, hook) => {
    const cwd = fixture()
    const home = user ? homeFixture() : cwd

    const scope = (folder: string) =>
      user ? ['--scope', 'user', '--home', folder] : []

    localSkill(cwd)
    success(cwd, 'init', ...scope(home))

    success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      ...scope(home),
    )

    const options = user
      ? `{ scope: "user", home: ${JSON.stringify(home)} }`
      : '{ scope: "project" }'

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", ${options}, { ${hook}: () => process.exit(75) })`,
      home,
    )

    const copied = join(directory('atlas-copied-'), 'copy')
    cpSync(home, copied, { recursive: true, verbatimSymlinks: true })
    const copiedCwd = user ? cwd : copied
    const [stage] = stagingFolders(copied)
    expect(stage).toBeDefined()
    const staging = join(copied, '.agents/skills', stage!)
    const moved = hook === 'afterRemove'

    const doctor = success(copiedCwd, 'doctor', ...scope(copied))
    expect(doctor).not.toContain('Run atlas sync to recover it')

    expect(doctor).toContain(
      'Skill staging directory belongs to a recorded removal that this machine did not start, as in a copied project or profile.',
    )

    expect(doctor).toContain(
      moved
        ? `atlas sync drops the record and leaves this folder.\nTo delete it, run:\n  rm -r ${staging}`
        : 'atlas sync drops the record and removes this empty folder.',
    )

    const sync = success(copiedCwd, 'sync', ...scope(copied))

    expect(sync).toContain(
      `Discarded the record of an interrupted removal of skill copy at ${join(copied, '.agents/skills/review-check')} because its staging folder is not the one this machine created, as in a copied project or profile.`,
    )

    if (moved) {
      expect(sync).toContain(
        `Left the folder ${staging} because Atlas cannot show that it created it.\nTo delete it, run:\n  rm -r ${staging}`,
      )

      expect(existsSync(staging)).toBe(true)
    } else {
      expect(sync).toContain('Removed its empty staging folder.')
      expect(existsSync(staging)).toBe(false)
    }

    expect(readdirSync(join(copied, '.atlas/skill-removals'))).toEqual([])
    success(copiedCwd, 'sync', ...scope(copied))

    expect(success(copiedCwd, 'doctor', ...scope(copied))).not.toContain(
      'Recorded skill',
    )

    // The original keeps its journal and recovers on its own.
    expect(success(cwd, 'sync', ...scope(home))).toContain(
      'Finished interrupted removal',
    )
  },
)
