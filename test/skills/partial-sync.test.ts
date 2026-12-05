import { join, relative } from 'node:path'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  personalProfileSupport,
  homesSupport,
  shellArgument,
} from '../support/index.ts'

const { fixture, homeFixture, runner, put, json } = personalProfileSupport
const { homeTest } = homesSupport

// A personal profile that selects the council pack and its skill.
function profile() {
  const cwd = fixture()
  const home = homeFixture()
  mkdirSync(join(home, '.claude'))
  const run = runner(cwd, home)

  const success = (args: string[]) => {
    const result = run(args)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)

    return result.stdout
  }

  success(['init'])
  const pack = join(home, '.atlas/packs/council')

  put(
    join(pack, '1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'council',
      version: '1.0.0',
      resources: [
        { kind: 'instructions', path: '1.0.0.md' },
        { kind: 'skill', path: 'skills/council' },
      ],
    }),
  )

  put(join(pack, '1.0.0.md'), '# Council rules\n')

  put(
    join(pack, 'skills/council/SKILL.md'),
    '---\nname: council\ndescription: Council.\n---\n\nCouncil body.\n',
  )

  success(['source', 'add', 'personal', join(home, '.atlas/packs')])
  success(['add', 'personal/council@1.0.0'])
  success(['skill', 'add', 'personal/council@1.0.0'])

  const lock = join(home, '.atlas/atlas.skills.lock.json')
  const locked = readFileSync(lock)

  return {
    run,
    success,
    home,
    copy: join(home, '.claude/skills/council'),
    guidance: join(home, '.claude/CLAUDE.md'),
    // Drops the council skill's lock entry, so sync cannot load it.
    breakLock: () => writeFileSync(lock, '{"schema":1,"skills":{}}\n'),
    restoreLock: () => writeFileSync(lock, locked),
  }
}

// Every entry under the paths, with file bytes and link targets.
function tree(root: string, paths: readonly string[]) {
  const entries: Record<string, string> = {}

  const visit = (path: string) => {
    if (!existsSync(path) && !isLink(path)) return

    const name = relative(root, path).replaceAll('\\', '/')
    const entry = lstatSync(path)

    if (entry.isSymbolicLink()) {
      entries[name] = `link ${readlinkSync(path)}`

      return
    }

    if (entry.isFile()) {
      entries[name] = readFileSync(path).toString('base64')

      return
    }

    entries[name] = 'folder'

    for (const child of readdirSync(path)) visit(join(path, child))
  }

  for (const path of paths) visit(join(root, path))

  return entries
}

function isLink(path: string) {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

const skillState = (home: string) =>
  tree(home, [
    '.claude/skills',
    '.atlas/atlas.skills.json',
    '.atlas/atlas.skills.lock.json',
    '.atlas/skill-installs.json',
    '.atlas/skill-cache',
    '.atlas/skill-transactions',
    '.atlas/skill-removals',
  ])

homeTest(
  'sync writes guidance and changes no skill when a skill lost its lock entry',
  () => {
    const { run, home, guidance, breakLock, restoreLock } = profile()
    breakLock()
    put(join(home, '.atlas/rules/personal.md'), '# A new personal rule\n')
    const before = skillState(home)

    const result = run(['sync'])
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('Synced guidance from pinned packs.')

    expect(result.stderr).toContain(
      `Skill "council" did not sync. Missing or stale lock for skill "council". Rerun atlas skill add --scope user --home ${shellArgument(home)} with the same source and hosts.\n  Atlas changed no skill in this run.\n`,
    )

    expect(result.stderr).toContain(
      'Fix the skill, then run atlas sync --scope user --home ',
    )

    expect(readFileSync(guidance, 'utf8')).toContain('# A new personal rule')
    expect(skillState(home)).toEqual(before)

    restoreLock()
    const rerun = run(['sync'])
    expect(rerun.stderr).toBe('')
    expect(rerun.code).toBe(0)
    expect(rerun.stdout).toContain('Guidance is up to date.')
  },
)

homeTest(
  'a failed skill sync repeats on rerun while guidance stays up to date',
  () => {
    const { run, home, breakLock } = profile()
    breakLock()
    put(join(home, '.atlas/rules/personal.md'), '# A new personal rule\n')
    expect(run(['sync']).code).toBe(1)

    const rerun = run(['sync'])
    expect(rerun.code).toBe(1)
    expect(rerun.stdout).toContain('Guidance is up to date.')
    expect(rerun.stderr).toContain('Skill "council" did not sync.')
  },
)

homeTest(
  'a dry run with a failing skill writes nothing and exits with 1',
  () => {
    const { run, home, guidance, breakLock } = profile()
    breakLock()
    put(join(home, '.atlas/rules/personal.md'), '# A new personal rule\n')
    const before = tree(home, ['.'])

    const result = run(['sync', '--dry-run'])
    expect(result.code).toBe(1)
    expect(result.stdout).toContain('Would sync guidance from pinned packs.')

    expect(result.stderr).toContain(
      'Skill "council" did not sync. Missing or stale lock for skill "council".',
    )

    expect(result.stderr).toContain('Atlas changed no skill in this run.')
    expect(tree(home, ['.'])).toEqual(before)
    expect(readFileSync(guidance, 'utf8')).not.toContain('A new personal rule')
  },
)

// atlas remove saves atlas.json before the skill step, so a skill failure
// leaves the pack removed and gives the step that finishes the work.
homeTest(
  'remove with a failing skill saves atlas.json and prints the next step',
  () => {
    const { run, home, copy, guidance, breakLock, restoreLock } = profile()
    breakLock()
    const before = skillState(home)

    const removed = run(['remove', 'personal/council'])
    expect(removed.code).toBe(1)

    expect(removed.stdout).toContain(
      'Removed personal/council and synced guidance.',
    )

    expect(removed.stderr).toContain(
      'Skill "council" did not sync. Missing or stale lock for skill "council".',
    )

    expect(removed.stderr).toContain(
      'Atlas changed no skill in this run.\n  Atlas saved ~/.atlas/atlas.json without personal/council and wrote the guidance.\n  atlas remove personal/council --scope user --home ',
    )

    expect(removed.stderr).toContain(
      ' now reports that the pack is not selected.\n',
    )

    expect(removed.stderr).toMatch(
      /Fix the skill, then run atlas sync --scope user --home .+ to finish\.\n/,
    )

    expect(json(join(home, '.atlas/atlas.json')).packs).toEqual({})
    expect(readFileSync(guidance, 'utf8')).not.toContain('Council rules')
    expect(skillState(home)).toEqual(before)

    restoreLock()
    const synced = run(['sync'])
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)
    expect(synced.stdout).toContain('Guidance is up to date.')

    expect(synced.stdout).toContain(
      `current: ~/${relative(home, copy).replaceAll('\\', '/')}`,
    )

    const again = run(['remove', 'personal/council'])
    expect(again.code).toBe(1)
    expect(again.stderr).toContain('Pack "personal/council" is not selected.')
  },
)
