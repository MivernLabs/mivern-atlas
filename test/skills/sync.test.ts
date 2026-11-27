import {
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { prepareSkillSync } from '../../src/skills/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, homeTest } = homesSupport
const { fixture, run, homeFixture, localSkill, instructions } = skillsSupport

test('a fresh checkout previews and restores declared skills from exact versions', () => {
  const author = fixture()
  const fresh = fixture()
  expect(run(author, 'init').code).toBe(0)

  expect(
    run(
      author,
      'skill',
      'add',
      'react@1.0.0',
      '--scope',
      'project',
      '--host',
      'codex',
      '--host',
      'claude',
    ).code,
  ).toBe(0)

  expect(run(fresh, 'init').code).toBe(0)

  for (const file of ['atlas.skills.json', 'atlas.skills.lock.json']) {
    writeFileSync(join(fresh, file), readFileSync(join(author, file)))
  }

  const preview = run(fresh, 'sync', '--offline', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('install:')
  expect(existsSync(join(fresh, '.agents'))).toBe(false)
  expect(existsSync(join(fresh, '.atlas', 'skill-cache'))).toBe(false)
  expect(run(fresh, 'sync', '--offline').code).toBe(0)
  const folder = join(fresh, '.claude', 'skills', 'remote-data-ownership')

  expect(readFileSync(join(folder, 'SKILL.md'))).toEqual(
    readFileSync(
      join(author, '.claude', 'skills', 'remote-data-ownership', 'SKILL.md'),
    ),
  )

  rmSync(join(fresh, '.agents'), { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), '# My edits')
  expect(run(fresh, 'sync').stderr).toContain('local edits')
  expect(existsSync(join(fresh, '.agents'))).toBe(false)
})

homeTest(
  'user selections sync from another project without modifying its files',
  () => {
    const author = fixture()
    const other = fixture()
    const home = homeFixture()
    const source = localSkill(author)
    const scope = ['--scope', 'user', '--home', home]

    expect(
      run(
        author,
        'skill',
        'add',
        './review-check',
        ...scope,
        '--host',
        'claude',
      ).code,
    ).toBe(0)

    expect(existsSync(join(author, 'atlas.skills.json'))).toBe(false)

    expect(existsSync(join(home, '.atlas', 'atlas.skills.lock.json'))).toBe(
      true,
    )

    rmSync(source, { recursive: true })
    rmSync(join(home, '.claude/skills'), { recursive: true })
    const result = run(other, 'sync', ...scope, '--offline')
    expect(result.code).toBe(0)

    expect(result.stdout).toContain(
      'No personal guidance profile. Run atlas init --scope user.',
    )

    expect(existsSync(join(home, '.atlas/atlas.json'))).toBe(false)

    expect(
      readFileSync(
        join(home, '.claude', 'skills', 'review-check', 'SKILL.md'),
        'utf8',
      ),
    ).toBe(instructions)

    expect(existsSync(join(other, '.atlas'))).toBe(false)
  },
)

homeTest.each(['project', 'user'])(
  'scope %s takes both locks before publishing guidance or skills',
  (scope) => {
    const cwd = fixture()
    const root = scope === 'user' ? homeFixture() : cwd
    const args = scope === 'user' ? ['--scope', 'user', '--home', root] : []

    if (scope === 'user') mkdirSync(join(root, '.codex'))

    expect(run(cwd, 'init', ...args).code).toBe(0)
    localSkill(cwd)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...args)
        .code,
    ).toBe(0)

    const installed = join(root, '.agents/skills/review-check')
    rmSync(installed, { recursive: true })

    const guide = join(
      root,
      scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md',
    )

    writeFileSync(guide, '# Unchanged while locked\n')

    for (const name of ['.skill-write-lock', '.write-lock']) {
      const lock = join(root, '.atlas', name)
      mkdirSync(lock)
      const result = run(cwd, 'sync', ...args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('write lock')
      expect(readFileSync(guide, 'utf8')).toBe('# Unchanged while locked\n')
      expect(existsSync(installed)).toBe(false)
      rmSync(lock, { recursive: true })
    }

    expect(run(cwd, 'sync', ...args).code).toBe(0)
    expect(readFileSync(join(installed, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test('revalidates a prepared skill plan against the ledger under the lock', async () => {
  const cwd = fixture()
  localSkill(cwd)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  const prepared = await prepareSkillSync(cwd, 'project')
  const installed = join(cwd, '.agents/skills/review-check')
  rmSync(installed, { recursive: true })
  const changed = '{"schema":1,"skills":{}}\n'
  const ledger = join(cwd, 'atlas.skills.json')
  writeFileSync(ledger, changed)

  await expect(
    prepared.withWrite(async () => prepared.apply(prepared.validate())),
  ).rejects.toThrow('Skill selections changed during sync. Rerun the command.')

  expect(readFileSync(ledger, 'utf8')).toBe(changed)
  expect(existsSync(installed)).toBe(false)
})

homeTest(
  'sync rejects a guidance and skill destination in the same plan',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    const scope = ['--scope', 'user', '--home', home]

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
        .code,
    ).toBe(0)

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({ schema: 1, packs: {}, hosts: ['claude'] }),
    )

    const skill = join(home, '.agents/skills/review-check/SKILL.md')
    mkdirSync(join(home, '.claude'))
    symlinkSync(skill, join(home, '.claude/CLAUDE.md'))
    const result = run(cwd, 'sync', ...scope)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Multiple planned destinations')
    expect(readFileSync(skill, 'utf8')).toBe(instructions)
    expect(existsSync(join(home, '.atlas/atlas.lock.json'))).toBe(false)
  },
)

test('a project clone syncs cleanly, updates committed skills and keeps scopes without receipts', () => {
  const cwd = fixture()
  const clone = join(fixture(), 'clone')

  const git = (cwd: string, ...args: string[]) => {
    const result = Bun.spawnSync(['git', ...args], {
      cwd,
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
    })

    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)

    return result.stdout.toString()
  }

  git(cwd, 'init', '--quiet')
  localSkill(cwd)
  mkdirSync(join(cwd, 'web'))
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react', '--path', 'web').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)

  expect(
    readFileSync(join(cwd, 'atlas.skills.lock.json'), 'utf8'),
  ).not.toContain('"identity"')

  git(cwd, 'add', '--all')

  expect(git(cwd, 'ls-files', '.atlas')).toBe(
    '.atlas/.gitignore\n.atlas/rules/project.md\n',
  )

  git(
    cwd,
    '-c',
    'user.name=Atlas Test',
    '-c',
    'user.email=atlas@example.test',
    'commit',
    '--quiet',
    '-m',
    'Initial project',
  )

  git(cwd, 'clone', '--quiet', cwd, clone)
  expect(run(clone, 'sync').code).toBe(0)
  expect(git(clone, 'status', '--porcelain', '--untracked-files=all')).toBe('')
  const agents = readFileSync(join(clone, 'web/AGENTS.md'))
  const bridge = readFileSync(join(clone, 'web/CLAUDE.md'))
  const remove = run(clone, 'scope', 'remove', 'web')
  expect(remove.code).toBe(0)

  expect(remove.stdout).toContain(
    'web/AGENTS.md: no creation record on this machine; kept.',
  )

  expect(remove.stdout).toContain(
    'web/CLAUDE.md: no creation record on this machine; kept.',
  )

  expect(readFileSync(join(clone, 'web/AGENTS.md'))).toEqual(agents)
  expect(readFileSync(join(clone, 'web/CLAUDE.md'))).toEqual(bridge)
  const updated = instructions + '\nVersion two.\n'
  writeFileSync(join(clone, 'review-check/SKILL.md'), updated)

  expect(run(clone, 'skill', 'add', './review-check').stdout).toContain(
    'update:',
  )

  expect(
    readFileSync(join(clone, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(updated)
})
