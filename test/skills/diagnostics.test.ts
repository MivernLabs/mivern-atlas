import {
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
  readFileSync,
  renameSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shellArgument,
  skillsSupport,
  withoutAccess,
  deniedError,
} from '../support/index.ts'

const { test, homeTest } = homesSupport
const { fixture, localSkill, run, homeFixture, instructions } = skillsSupport

test('default project installs use the covering set and report deliberate duplicates once', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  const installed = run(cwd, 'skill', 'add', './review-check')
  expect(installed.code).toBe(0)
  expect(installed.stdout.trim().split('\n')).toHaveLength(3)

  for (const dir of ['.agents', '.claude', '.kiro']) {
    expect(
      existsSync(join(cwd, dir, 'skills', 'review-check', 'SKILL.md')),
    ).toBe(true)
  }

  const explicit = run(cwd, 'skill', 'add', './review-check', '--host', 'all')
  expect(explicit.code).toBe(0)

  expect(
    explicit.stdout
      .trim()
      .split('\n')
      .every((line) => line.includes(' current:')),
  ).toBe(true)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(
    doctor.stdout
      .split('\n')
      .filter((line) =>
        line.includes('duplicate copies of skill "review-check"'),
      ),
  ).toEqual([
    expect.stringMatching(
      diagnosticRow(
        'info',
        '.agents/skills/review-check/SKILL.md',
        'Cursor, Copilot, Goose, Muse Code can read duplicate copies of skill "review-check" from .agents/skills/review-check/SKILL.md, .claude/skills/review-check/SKILL.md.',
      ),
    ),
  ])
})

homeTest(
  'defaults user skills to detected hosts and reports legacy Codex duplicates',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    const home = homeFixture()
    const legacy = join(home, '.codex', 'skills')
    mkdirSync(legacy, { recursive: true })
    mkdirSync(join(home, '.kiro'))
    localSkill(legacy)
    const scope = ['--scope', 'user', '--home', home]
    expect(run(cwd, 'init', ...scope).code).toBe(0)
    const result = run(cwd, 'skill', 'add', './review-check', ...scope)
    expect(result.code).toBe(0)
    expect(result.stdout.trim().split('\n')).toHaveLength(2)
    expect(result.stdout).toContain('.agents/skills')
    expect(result.stdout).toContain('.kiro/skills')
    const doctor = run(cwd, 'doctor', ...scope, '--json')
    expect(doctor.code).toBe(0)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({
        ok: true,
        level: 'warn',
        message: expect.stringContaining(
          'Codex can read duplicate copies of skill "review-check"',
        ),
      }),
    )
  },
)

test("project doctor checks duplicates against each skill's own selected hosts", () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  const other = join(cwd, '.claude/skills/review-check')
  cpSync(join(cwd, '.agents/skills/review-check'), other, { recursive: true })
  expect(run(cwd, 'doctor').stdout).not.toContain('duplicate copies')
})

homeTest(
  'doctor groups declared names across selected hosts and warns separately on malformed metadata',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const args = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.atlas'))
    const manifest = join(home, '.atlas/atlas.json')

    const select = (hosts: string[]) =>
      writeFileSync(manifest, JSON.stringify({ schema: 1, hosts, packs: {} }))

    select(['cursor', 'muse', 'opencode', 'amp'])

    for (const path of [
      '.agents/skills/first',
      '.claude/skills/second',
      '.codex/skills/broken',
    ]) {
      mkdirSync(join(home, path), { recursive: true })

      writeFileSync(
        join(home, path, 'SKILL.md'),
        path.endsWith('broken') ? '# Missing frontmatter\n' : instructions,
      )
    }

    expect(run(cwd, 'sync', ...args).code).toBe(0)
    const sync = run(cwd, 'sync', ...args)
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain('Cursor: unsupported, skipped.')
    expect(sync.stderr).toContain('Muse Code: unsupported, skipped.')

    const warnings = () => {
      const result = run(cwd, 'doctor', ...args, '--json')
      expect(result.code).toBe(0)

      return JSON.parse(result.stdout).filter((item: { message: string }) =>
        /duplicate copies|Malformed skill metadata/.test(item.message),
      )
    }

    expect(warnings()).toEqual([
      {
        ok: true,
        level: 'warn',
        file: '~/.codex/skills/broken/SKILL.md',
        message:
          'Malformed skill metadata. SKILL.md must start with YAML front matter.',
      },
      {
        ok: true,
        level: 'warn',
        file: '~/.agents/skills/first/SKILL.md',
        message:
          'Cursor, Muse Code can read duplicate copies of skill "review-check" from ~/.agents/skills/first/SKILL.md, ~/.claude/skills/second/SKILL.md.',
      },
    ])

    select(['opencode', 'amp'])
    const exempt = join(home, '.claude/skills/malformed')
    mkdirSync(exempt)
    writeFileSync(join(exempt, 'SKILL.md'), '# Missing frontmatter\n')
    expect(warnings()).toEqual([])
  },
)

test.skipIf(process.getuid?.() === 0)(
  'unmanaged inspection reports an unexpected filesystem error with its cause',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    const base = join(cwd, '.agents/skills')
    mkdirSync(base, { recursive: true })
    const installed = join(localSkill(base), 'SKILL.md')

    withoutAccess(installed, () => {
      const result = run(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
      )

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('Cannot check unmanaged skill')

      expect(result.stderr).toMatch(
        new RegExp(`${deniedError.code}|Permission denied`),
      )

      expect(existsSync(join(base, 'review-check/.atlas-skill.json'))).toBe(
        false,
      )
    })

    expect(readFileSync(installed, 'utf8')).toBe(instructions)
  },
)

test.each(['SKILL.md', 'reference.md'])(
  'doctor fails like sync when a managed copy has an edited %s',
  (edited) => {
    const cwd = fixture()
    const skill = localSkill(cwd)
    writeFileSync(join(skill, 'reference.md'), 'Reference.\n')
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    expect(run(cwd, 'doctor').code).toBe(0)
    writeFileSync(join(cwd, '.agents/skills/review-check', edited), 'Edited.\n')
    const sync = run(cwd, 'sync', '--dry-run')
    expect(sync.code).toBe(1)
    const doctor = run(cwd, 'doctor', '--json')
    expect(doctor.code).toBe(1)

    expect(JSON.parse(doctor.stdout)).toContainEqual({
      ok: false,
      level: 'fail',
      file: '.agents/skills/review-check/SKILL.md',
      message: sync.stderr
        .split('\n', 1)[0]!
        .replace(/^\S+ Skill "review-check" did not sync\. /, ''),
    })
  },
)

test('doctor fails like sync when a supporting file is added to a managed copy', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(cwd, '.agents/skills/review-check/notes.md'), 'Mine.\n')
  expect(run(cwd, 'sync').stderr).toContain('has local edits')
  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    'has local edits. Back it up before reinstalling.',
  )
})

homeTest('doctor fails like sync when the skill lock is moved aside', () => {
  const cwd = fixture()
  localSkill(cwd)
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]

  const cases = [
    {
      args: [] as string[],
      lock: join(cwd, 'atlas.skills.lock.json'),
      file: 'atlas.skills.lock.json',
      flags: '',
    },
    {
      args: scope,
      lock: join(home, '.atlas/atlas.skills.lock.json'),
      file: '~/.atlas/atlas.skills.lock.json',
      flags: ` --scope user --home ${shellArgument(home)}`,
    },
  ]

  for (const { args, lock, file, flags } of cases) {
    expect(run(cwd, 'init', ...args).code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...args)
        .code,
    ).toBe(0)

    renameSync(lock, `${lock}.bak`)
    const sync = run(cwd, 'sync', '--dry-run', ...args)
    expect(sync.code).toBe(1)
    const doctor = run(cwd, 'doctor', '--json', ...args)
    expect(doctor.code).toBe(1)

    const message = `Skill "review-check" did not sync. Missing or stale lock for skill "review-check". Rerun atlas skill add${flags} with its pinned source and hosts.`

    expect(JSON.parse(doctor.stdout)).toContainEqual({
      ok: false,
      level: 'fail',
      file,
      message,
    })

    expect(sync.stderr).toContain(message)
  }
})
