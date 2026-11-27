import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'bun:test'

import { replaceFile } from '../src/files/index.ts'
import { installSkill, prepareSkillSync } from '../src/skills/index.ts'
import { directory, homeDirectory, homeTest, test } from './support/homes.ts'

const cli = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const instructions =
  '---\nname: review-check\ndescription: Review a bounded change.\n---\n\nReview the diff.\n'

function fixture() {
  return directory('atlas-skill-test-')
}

function homeFixture() {
  return homeDirectory('atlas-skill-test-home-')
}

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: { ...process.env, PATH: '', CODEX_HOME: '', COPILOT_HOME: '' },
  })
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

function localSkill(root: string) {
  const directory = join(root, 'review-check')
  mkdirSync(directory)
  writeFileSync(join(directory, 'SKILL.md'), instructions)
  return directory
}

homeTest(
  'copies an entire skill without running scripts and leaves an unselected scope untouched',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const source = localSkill(cwd)
    mkdirSync(join(source, 'assets'))
    mkdirSync(join(source, 'scripts'))
    const data = Buffer.from([0, 255, 127])
    writeFileSync(join(source, 'assets', 'icon.bin'), data)
    const script = join(source, 'scripts', 'verify')
    writeFileSync(script, '#!/bin/sh\ntouch should-not-run\n')
    chmodSync(script, 0o755)
    const options = [
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--host',
      'codex',
      '--host',
      'claude',
    ]
    expect(run(cwd, ...options, '--dry-run').stdout).toContain('install:')
    expect(existsSync(join(home, '.agents'))).toBe(false)
    expect(run(cwd, ...options).code).toBe(0)
    expect(existsSync(join(cwd, '.agents'))).toBe(false)
    expect(existsSync(join(cwd, 'should-not-run'))).toBe(false)
    for (const host of ['.agents', '.claude']) {
      const installed = join(home, host, 'skills', 'review-check')
      expect(readFileSync(join(installed, 'SKILL.md'), 'utf8')).toBe(
        instructions,
      )
      expect(readFileSync(join(installed, 'assets', 'icon.bin'))).toEqual(data)
      if (process.platform !== 'win32')
        expect(
          statSync(join(installed, 'scripts', 'verify')).mode & 0o111,
        ).toBe(0o111)
    }
    expect(run(cwd, ...options).stdout).toContain('current:')
  },
)

homeTest(
  'adopts an identical unmanaged copy without rewriting its resources',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    const home = homeFixture()
    const base = join(home, '.claude', 'skills')
    mkdirSync(base, { recursive: true })
    const installed = localSkill(base)
    const original = statSync(join(installed, 'SKILL.md'))
    const args = [
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--host',
      'claude',
    ]
    expect(run(cwd, ...args, '--dry-run').stdout).toContain('adopt:')
    expect(existsSync(join(installed, '.atlas-skill.json'))).toBe(false)
    expect(run(cwd, ...args).stdout).toContain('adopt:')
    expect(statSync(join(installed, 'SKILL.md')).ino).toBe(original.ino)
    expect(
      readFileSync(join(installed, '.atlas-skill.json'), 'utf8'),
    ).toContain('"source":')
    expect(run(cwd, ...args).stdout).toContain('current:')
  },
)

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
      .every((line) => line.startsWith('current:')),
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
    'INFO .agents/skills/review-check/SKILL.md: Cursor, Copilot, Goose, Muse Code can read duplicate copies of skill "review-check" from .agents/skills/review-check/SKILL.md, .claude/skills/review-check/SKILL.md.',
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
    expect(result.stdout).toContain(join('.agents', 'skills'))
    expect(result.stdout).toContain(join('.kiro', 'skills'))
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

test('preflights both hosts and preserves unmanaged copies and local edits', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const existing = join(cwd, '.claude', 'skills', 'review-check')
  mkdirSync(existing, { recursive: true })
  writeFileSync(join(existing, 'SKILL.md'), '# My own work\n')
  const base = [
    'skill',
    'add',
    './review-check',
    '--scope',
    'project',
    '--host',
    'codex',
  ]
  expect(run(cwd, ...base, '--host', 'claude').stderr).toContain(
    'unmanaged skill',
  )
  expect(existsSync(join(cwd, '.agents'))).toBe(false)
  expect(readFileSync(join(existing, 'SKILL.md'), 'utf8')).toBe(
    '# My own work\n',
  )
  expect(run(cwd, ...base).code).toBe(0)
  const installed = join(cwd, '.agents', 'skills', 'review-check', 'SKILL.md')
  writeFileSync(
    join(source, 'SKILL.md'),
    instructions + '\nUpstream improvement.\n',
  )
  expect(run(cwd, ...base).stdout).toContain('update:')
  expect(readFileSync(installed, 'utf8')).toContain('Upstream improvement.')
  writeFileSync(installed, '# Local improvement\n')
  expect(run(cwd, ...base).stderr).toContain('local edits')
  expect(readFileSync(installed, 'utf8')).toBe('# Local improvement\n')
})

test('installs a pack skill while preserving the existing guidance pin', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react@1.0.0').code).toBe(0)
  const lockPath = join(cwd, 'atlas.lock.json')
  const lock = readFileSync(lockPath, 'utf8')
  const base = ['--scope', 'project', '--host', 'codex']
  expect(run(cwd, 'skill', 'add', 'core', ...base).stderr).toContain(
    'no skills at the selected version',
  )
  expect(run(cwd, 'skill', 'add', 'react', ...base).code).toBe(0)
  expect(readFileSync(lockPath, 'utf8')).toBe(lock)
  expect(
    existsSync(
      join(cwd, '.agents', 'skills', 'remote-data-ownership', 'SKILL.md'),
    ),
  ).toBe(true)
})

test('installs each bundled worked example with its reference and source provenance', () => {
  const examples = [
    ['react', 'remote-data-ownership', 'pagination.md', 'cancelRefetch: false'],
    [
      'hono-services',
      'hono-endpoint',
      'validated-endpoint.md',
      'satisfies ProjectResponse',
    ],
    ['rails', 'active-storage-uploads', 's3-configuration.md', 'if_none_match'],
    [
      'react-type-based',
      'react-route-slice',
      'route-slice.md',
      'skipPollAttempt',
    ],
  ] as const
  for (const [pack, name, reference, marker] of examples) {
    const cwd = fixture()
    const result = run(
      cwd,
      'skill',
      'add',
      pack,
      '--scope',
      'project',
      '--host',
      'codex',
      '--host',
      'claude',
    )
    expect(result.code).toBe(0)
    for (const host of ['.agents', '.claude']) {
      const installed = join(cwd, host, 'skills', name)
      expect(readFileSync(join(installed, 'SKILL.md'), 'utf8')).toContain(
        `references/${reference}`,
      )
      expect(
        readFileSync(join(installed, 'references', reference), 'utf8'),
      ).toContain(marker)
    }
    const lock = JSON.parse(
      readFileSync(join(cwd, 'atlas.skills.lock.json'), 'utf8'),
    )
    expect(JSON.stringify(lock)).toContain(`atlas:${pack}/skills/${name}`)
  }
})

test('rejects symlinked resources and host directories', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const outside = fixture()
  writeFileSync(join(outside, 'private.txt'), 'Outside the skill')
  symlinkSync(join(outside, 'private.txt'), join(source, 'linked.txt'), 'file')
  const base = [
    'skill',
    'add',
    './review-check',
    '--scope',
    'project',
    '--host',
    'codex',
  ]
  expect(run(cwd, ...base).stderr).toContain('regular file')
  rmSync(join(source, 'linked.txt'))
  symlinkSync(outside, join(cwd, '.agents'), 'dir')
  expect(run(cwd, ...base).stderr).toContain('uses symlink')
  expect(existsSync(join(outside, 'skills'))).toBe(false)
})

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

test.each([false, true])(
  'covering-set changes preserve edited copies when local edits are %p',
  (edited) => {
    const cwd = fixture()
    localSkill(cwd)
    const command = ['skill', 'add', './review-check', '--host', 'opencode']
    expect(run(cwd, ...command).code).toBe(0)
    const old = join(cwd, '.agents/skills/review-check/SKILL.md')
    const next = join(cwd, '.claude/skills/review-check/SKILL.md')
    const oldContent = edited ? '# Local work\n' : instructions
    writeFileSync(old, oldContent)
    mkdirSync(join(next, '..'), { recursive: true })
    writeFileSync(next, '# Unmanaged\n')
    expect(run(cwd, ...command, '--host', 'claude').code).toBe(1)
    expect(readFileSync(old, 'utf8')).toBe(oldContent)
    expect(readFileSync(next, 'utf8')).toBe('# Unmanaged\n')
    rmSync(join(next, '..'), { recursive: true })
    const result = run(cwd, ...command, '--host', 'claude')
    expect(result.code).toBe(0)
    expect(readFileSync(next, 'utf8')).toBe(instructions)
    if (edited) {
      expect(readFileSync(old, 'utf8')).toBe('# Local work\n')
      expect(result.stdout).toContain('because it has local edits')
    } else {
      expect(existsSync(old)).toBe(false)
      expect(result.stdout).toContain('Removed obsolete skill copy')
    }
  },
)

test('sync previews and removes only the recorded obsolete covering-set copy', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)
  const obsolete = join(cwd, '.claude/skills/review-check')
  const userCopy = join(cwd, '.kiro/skills/review-check')
  cpSync(obsolete, userCopy, { recursive: true })
  writeFileSync(
    join(cwd, 'atlas.skills.json'),
    '{"schema":1,"skills":{"review-check":{"request":"./review-check","hosts":["codex"]}}}',
  )
  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain(
    `Would remove obsolete skill copy ${obsolete}`,
  )
  expect(preview.stdout).not.toContain(userCopy)
  expect(existsSync(obsolete)).toBe(true)
  expect(run(cwd, 'sync').stdout).toContain(
    `Removed obsolete skill copy at ${obsolete}`,
  )
  expect(existsSync(obsolete)).toBe(false)
  expect(readFileSync(join(userCopy, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)
  expect(readFileSync(join(userCopy, 'SKILL.md'), 'utf8')).toBe(instructions)
})

test('keeps and reports a recorded obsolete copy with an added empty directory', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  const add = ['skill', 'add', './review-check', '--host', 'opencode']
  expect(run(cwd, ...add).code).toBe(0)
  const added = join(cwd, '.agents/skills/review-check/my-work/empty')
  mkdirSync(added, { recursive: true })
  const preview = run(cwd, ...add, '--host', 'claude', '--dry-run')
  expect(preview.stdout).not.toContain('Would remove obsolete')
  const result = run(cwd, ...add, '--host', 'claude')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Left obsolete skill copy')
  expect(existsSync(added)).toBe(true)
  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

test('the first sync of a legacy skill lock records current paths without cleaning other copies', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'opencode').code,
  ).toBe(0)
  const file = join(cwd, 'atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(file, 'utf8'))
  delete lock.skills['review-check'].paths
  rmSync(join(cwd, '.atlas/skill-installs.json'))
  writeFileSync(file, JSON.stringify(lock))
  writeFileSync(
    join(cwd, 'atlas.skills.json'),
    '{"schema":1,"skills":{"review-check":{"request":"./review-check","hosts":["claude"]}}}',
  )
  expect(run(cwd, 'sync').code).toBe(0)
  expect(
    JSON.parse(readFileSync(file, 'utf8')).skills['review-check'].paths,
  ).toEqual([
    expect.objectContaining({
      requested: '.claude/skills/review-check',
      destination: '.claude/skills/review-check',
    }),
  ])
  expect(run(cwd, 'sync').code).toBe(0)
  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

test('skill updates stage inside skills and clean up after successful and failed publication', async () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const base = join(cwd, '.agents/skills')
  const installed = join(base, 'review-check/SKILL.md')
  const installOptions = {
    scope: 'project' as const,
    hosts: ['codex' as const],
  }
  await installSkill(cwd, './review-check', installOptions)
  const updated = instructions + '\nNew instructions.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)
  const markdownOutsideSkills = () =>
    readdirSync(join(cwd, '.agents'), {
      recursive: true,
      encoding: 'utf8',
    }).filter((path) => path.endsWith('.md') && !path.startsWith('skills/'))
  expect(markdownOutsideSkills()).toEqual([])

  await expect(
    installSkill(cwd, './review-check', installOptions, (staged) => {
      expect(relative(base, staged)).toMatch(
        /^\.atlas-staging-review-check\.[^/]+\/staged$/,
      )
      expect(markdownOutsideSkills()).toEqual([])
      expect(readFileSync(join(staged, 'SKILL.md'), 'utf8')).toBe(updated)
      expect(readFileSync(installed, 'utf8')).toBe(instructions)
      throw new Error('Injected publish failure')
    }),
  ).rejects.toThrow('Injected publish failure')
  expect(readFileSync(installed, 'utf8')).toBe(instructions)
  expect(readdirSync(base)).toEqual(['review-check'])
  expect(markdownOutsideSkills()).toEqual([])

  expect(await installSkill(cwd, './review-check', installOptions)).toContain(
    'update:',
  )
  expect(readFileSync(installed, 'utf8')).toBe(updated)
  expect(readdirSync(base)).toEqual(['review-check'])
  expect(markdownOutsideSkills()).toEqual([])
})

test('sync restores a recorded interrupted backup and doctor reports unrecorded and legacy staging', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)
  const base = join(cwd, '.agents/skills')
  const target = join(base, 'review-check')
  const records = join(cwd, '.atlas/skill-transactions')
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { renameSync } from "node:fs";
    import { basename } from "node:path";
    import { installSkill } from ${JSON.stringify(new URL('../src/skills/index.ts', import.meta.url).pathname)};
    await installSkill(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        renameSync(from, to);
        if (basename(to) === "previous") process.exit(75);
      },
    });
  `,
    ],
    { cwd },
  )
  expect(child.exitCode).toBe(75)
  expect(readdirSync(records)).toHaveLength(1)
  expect(existsSync(target)).toBe(false)
  const userNotes = join(base, '.atlas-staging-notes/personal.md')
  const legacy = join(cwd, '.agents/.atlas-skill-K89z1A/SKILL.md')
  for (const file of [userNotes, legacy]) {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '# Keep this\n')
  }

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('FAIL .atlas/.skill-write-lock:')
  expect(doctor.stdout).toContain(
    'Skill "review-check" is missing from its recorded install path.',
  )
  expect(doctor.stdout).toMatch(
    /WARN .atlas\/skill-transactions\/.* needs manual review/,
  )
  expect(doctor.stdout).toContain(
    'WARN .agents/skills/.atlas-staging-notes: Skill staging directory needs manual review.',
  )
  expect(doctor.stdout).toContain(
    'WARN .agents/.atlas-skill-K89z1A: Skill staging directory needs manual review.',
  )
  // skill add holds the manifest lock as well, so the killed process left both.
  expect(doctor.stdout).toContain('FAIL .atlas/.write-lock:')
  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })
  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('Would restore interrupted skill backup')
  expect(existsSync(target)).toBe(false)
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stdout).toContain('Restored interrupted skill backup')
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(readdirSync(records)).toEqual([])
  expect(readFileSync(userNotes, 'utf8')).toBe('# Keep this\n')
  expect(readFileSync(legacy, 'utf8')).toBe('# Keep this\n')
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('forces two-rename publication and restores the backup when the second rename fails', async () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const options = { scope: 'project' as const, hosts: ['codex' as const] }
  await installSkill(cwd, './review-check', options)
  const base = join(cwd, '.agents/skills')
  const installed = join(base, 'review-check/SKILL.md')
  const ledger = join(cwd, 'atlas.skills.lock.json')
  const before = readFileSync(ledger)
  const updated = instructions + '\nUpdated.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)
  const renames: string[] = []
  let fail = true
  const hooks = {
    exchange: () => false,
    rename(from: string, to: string) {
      renames.push(relative(base, from).split('/').at(-1)!)
      if (from.endsWith('/staged') && fail) {
        expect(existsSync(installed)).toBe(false)
        throw new Error('Injected second rename failure')
      }
      renameSync(from, to)
    },
  }
  await expect(
    installSkill(cwd, './review-check', options, undefined, hooks),
  ).rejects.toThrow('Injected second rename failure')
  expect(renames.splice(0)).toEqual(['review-check', 'staged', 'previous'])
  expect(readFileSync(installed, 'utf8')).toBe(instructions)
  expect(readFileSync(ledger)).toEqual(before)
  expect(readdirSync(base)).toEqual(['review-check'])
  fail = false
  expect(
    await installSkill(cwd, './review-check', options, undefined, hooks),
  ).toContain('update:')
  expect(renames).toEqual(['review-check', 'staged'])
  expect(readFileSync(installed, 'utf8')).toBe(updated)
  expect(readdirSync(base)).toEqual(['review-check'])
})

homeTest(
  'refuses a linked skill base that resolves to reserved .agents Markdown',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    mkdirSync(join(home, '.agents/shared'), { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync('../.agents/shared', join(home, '.claude/skills'))
    const result = run(
      cwd,
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--host',
      'claude',
    )
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Refusing reserved destination')
    expect(readdirSync(join(home, '.agents/shared'))).toEqual([])
    expect(existsSync(join(home, '.atlas'))).toBe(false)
  },
)

homeTest(
  'refuses to publish to a stale skill base when the user relinks it during staging',
  async () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    const former = join(home, 'former')
    const next = join(home, 'next')
    const linked = join(home, '.claude/skills')
    for (const dir of [former, next, join(home, '.claude')]) mkdirSync(dir)
    symlinkSync(former, linked)
    const options = { scope: 'user' as const, hosts: ['claude' as const], home }
    await expect(
      installSkill(cwd, './review-check', options, () => {
        rmSync(linked)
        symlinkSync(next, linked)
      }),
    ).rejects.toThrow('changed during reconciliation')
    expect(readdirSync(former)).toEqual([])
    expect(readdirSync(next)).toEqual([])
    expect(await installSkill(cwd, './review-check', options)).toContain(
      'install:',
    )
    expect(readFileSync(join(next, 'review-check/SKILL.md'), 'utf8')).toBe(
      instructions,
    )
  },
)

homeTest('refuses a hard-linked user skill file', () => {
  const cwd = fixture()
  const home = homeFixture()
  localSkill(cwd)
  const add = [
    'skill',
    'add',
    './review-check',
    '--scope',
    'user',
    '--home',
    home,
    '--host',
    'claude',
  ]
  expect(run(cwd, ...add).code).toBe(0)
  const installed = join(home, '.claude/skills/review-check/SKILL.md')
  const other = join(home, 'personal.md')
  linkSync(installed, other)
  const result = run(cwd, ...add)
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('multiple hard links')
  expect(readFileSync(other, 'utf8')).toBe(instructions)
  expect(statSync(installed).nlink).toBe(2)
})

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
    expect(sync.stdout).toContain('Cursor: unsupported, skipped.')
    expect(sync.stdout).toContain('Muse Code: unsupported, skipped.')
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
          'Malformed skill metadata. SKILL.md must start with YAML frontmatter.',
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
    chmodSync(installed, 0)
    try {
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
      expect(result.stderr).toMatch(/EACCES|Permission denied/)
      expect(existsSync(join(base, 'review-check/.atlas-skill.json'))).toBe(
        false,
      )
    } finally {
      chmodSync(installed, 0o644)
    }
    expect(readFileSync(installed, 'utf8')).toBe(instructions)
  },
)

test('migrates a main-format skills ledger and .atlas/AGENTS.md in one sync', () => {
  const cwd = fixture()
  localSkill(cwd)
  mkdirSync(join(cwd, '.atlas'))
  writeFileSync(join(cwd, 'atlas.json'), '{"schema":1,"packs":{}}\n')
  const oldSelection =
    '{"schema":1,"skills":{"review-check":{"request":"./review-check","hosts":["claude","codex"]}}}\n'
  writeFileSync(join(cwd, 'atlas.skills.json'), oldSelection)
  writeFileSync(
    join(cwd, 'atlas.skills.lock.json'),
    JSON.stringify({
      schema: 1,
      skills: {
        'review-check': {
          source: 'path:review-check',
          sha256:
            'ea37f6321ce0844da8a6e72360a7865ea5ae388993c510cd96cc1b974c61a104',
          cache:
            'f2393d2ddf589ade4c46b1387c69f3fd76ba0090cb8e160a408af82d39e7d2d9',
          selection:
            'a66a9f8793095a81cc10255d527cd682a238029c784e4fdb19836e2ee2367657',
        },
      },
    }),
  )
  const oldGuidance = join(cwd, '.atlas/AGENTS.md')
  writeFileSync(
    oldGuidance,
    '<!-- atlas-generated: sha256=d7f37ce24d3d1c4ab95e85e5ea386c6adda0e6aaec20e28f158632116c3dcdac -->\n# Atlas guidance\n\nGenerated from atlas.json. Put project-specific instructions in the root AGENTS.md.\n',
  )
  writeFileSync(
    join(cwd, 'AGENTS.md'),
    '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n',
  )
  expect(run(cwd, 'sync', '--offline').code).toBe(0)
  expect(existsSync(oldGuidance)).toBe(false)
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toBe(
    '<!-- atlas:begin sha256=4c1f69b43dfbb272ff69429a13fce2c24b7ed8498892eb292526f3f2d23e427c -->\n' +
      'Generated by Atlas from .atlas/rules and the packs pinned in atlas.json. Edit those, then run atlas sync.\n' +
      'Rules from .atlas/rules take precedence over any pack rule they contradict.\n' +
      'Order: project rules, then pack rules.\n' +
      '<!-- atlas:end -->\n',
  )
  for (const path of ['.agents', '.claude']) {
    expect(
      readFileSync(join(cwd, path, 'skills/review-check/SKILL.md'), 'utf8'),
    ).toBe(instructions)
  }
  expect(existsSync(join(cwd, '.kiro'))).toBe(false)
  expect(readFileSync(join(cwd, 'atlas.skills.json'), 'utf8')).toBe(
    oldSelection,
  )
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

homeTest(
  'rechecks the recorded obsolete route before cleanup and keeps the new publication recoverable',
  async () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    const former = join(home, 'former')
    const next = join(home, 'next')
    const linked = join(home, '.agents/skills')
    for (const dir of [former, next, join(home, '.agents')]) mkdirSync(dir)
    symlinkSync(former, linked)
    const old = { scope: 'user' as const, hosts: ['opencode' as const], home }
    const widened = { ...old, hosts: ['claude' as const] }
    await installSkill(cwd, './review-check', old)
    await expect(
      installSkill(cwd, './review-check', widened, () => {
        rmSync(linked)
        symlinkSync(next, linked)
      }),
    ).rejects.toThrow('changed during reconciliation')
    const obsolete = join(former, 'review-check/SKILL.md')
    const installed = join(home, '.claude/skills/review-check/SKILL.md')
    expect(readFileSync(obsolete, 'utf8')).toBe(instructions)
    expect(readFileSync(installed, 'utf8')).toBe(instructions)

    rmSync(linked)
    symlinkSync(former, linked)
    expect(await installSkill(cwd, './review-check', widened)).toContain(
      'Recovered recorded skill publication',
    )
    expect(existsSync(obsolete)).toBe(false)
    const state = JSON.parse(
      readFileSync(join(home, '.atlas/skill-installs.json'), 'utf8'),
    )
    expect(state.skills['review-check']).toEqual([
      expect.objectContaining({
        requested: '.claude/skills/review-check',
        destination: '.claude/skills/review-check',
      }),
    ])
    expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
  },
)

function selectProjectHosts(cwd: string, hosts: string[]) {
  const path = join(cwd, 'atlas.skills.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.skills['review-check'].hosts = hosts
  writeFileSync(path, JSON.stringify(manifest))
}

test('a legacy ledger records an identical new route as adoption and leaves it on host changes', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)
  const lockPath = join(cwd, 'atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  delete lock.skills['review-check'].paths
  writeFileSync(lockPath, JSON.stringify(lock))
  const base = join(cwd, '.claude/skills')
  mkdirSync(base, { recursive: true })
  const authored = localSkill(base)

  selectProjectHosts(cwd, ['claude'])
  const adopted = run(cwd, 'sync')
  expect(adopted.code).toBe(0)
  expect(adopted.stdout).toContain('adopt:')
  selectProjectHosts(cwd, ['codex'])
  const switched = run(cwd, 'sync')
  expect(switched.code).toBe(0)
  expect(switched.stdout).toContain('because it was adopted')
  expect(readFileSync(join(authored, 'SKILL.md'), 'utf8')).toBe(instructions)
})

test('a matching marker without a publication or adoption record does not permit an update', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)
  const lockPath = join(cwd, 'atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  delete lock.skills['review-check'].paths
  rmSync(join(cwd, '.atlas/skill-installs.json'))
  writeFileSync(lockPath, JSON.stringify(lock))
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nNew version.\n')
  const result = run(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  expect(result.stderr).toContain('did not record publishing or adopting')
  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

test.each([false, true])(
  'an adopted skill can update without becoming removable (interrupted: %s)',
  async (interrupted) => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)
    const base = join(cwd, '.claude/skills')
    mkdirSync(base, { recursive: true })
    const authored = localSkill(base)
    const options = { scope: 'project' as const, hosts: ['claude' as const] }
    if (interrupted) {
      await expect(
        installSkill(cwd, './review-check', options, undefined, {
          afterAdopt() {
            throw new Error('Interrupted after writing the adoption marker')
          },
        }),
      ).rejects.toThrow('Interrupted after writing the adoption marker')
      expect(existsSync(join(authored, '.atlas-skill.json'))).toBe(true)
      expect(existsSync(join(cwd, 'atlas.skills.lock.json'))).toBe(false)
      expect(run(cwd, 'sync').code).toBe(0)
    } else {
      expect(await installSkill(cwd, './review-check', options)).toContain(
        'adopt:',
      )
    }

    const updated = instructions + '\nUpdated after adoption.\n'
    writeFileSync(join(source, 'SKILL.md'), updated)
    expect(await installSkill(cwd, './review-check', options)).toContain(
      'update:',
    )
    expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
    selectProjectHosts(cwd, ['codex'])
    expect(run(cwd, 'sync').stdout).toContain('because it was adopted')
    expect(readFileSync(join(authored, 'SKILL.md'), 'utf8')).toBe(updated)
  },
)

function interruptUpdate(
  cwd: string,
  host: string,
  phase: 'backup' | 'publication',
) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { renameSync } from "node:fs";
    import { basename } from "node:path";
    import { installSkill } from ${JSON.stringify(new URL('../src/skills/index.ts', import.meta.url).pathname)};
    await installSkill(process.cwd(), "./review-check", { scope: "project", hosts: [${JSON.stringify(host)}] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        renameSync(from, to);
        if (${phase === 'backup' ? 'basename(to) === "previous"' : 'basename(from) === "staged"'}) process.exit(75);
      },
    });
  `,
    ],
    { cwd },
  )
  expect(child.exitCode).toBe(75)
  // skill add holds the manifest lock as well, so the killed process left both.
  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })
}

test.each(['keep.txt', 'staged/SKILL.md', 'previous/SKILL.md'])(
  'recovery preserves an unexpected or modified transaction entry at %s',
  (changed) => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)
    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)
    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
    interruptUpdate(cwd, 'codex', 'backup')
    const base = join(cwd, '.agents/skills')
    const staging = join(
      base,
      readdirSync(base).find((name) => name.startsWith('.atlas-staging-'))!,
    )
    writeFileSync(join(staging, changed), 'Keep for manual recovery.\n')
    const result = run(cwd, 'sync')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('for manual recovery')
    expect(readFileSync(join(staging, changed), 'utf8')).toBe(
      'Keep for manual recovery.\n',
    )
    expect(existsSync(join(staging, 'previous/.atlas-skill.json'))).toBe(true)
    expect(existsSync(join(staging, 'staged/.atlas-skill.json'))).toBe(true)
    expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toHaveLength(1)
  },
)

test('sync retires a verified publication journal after the covering set changes', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)
  const updated = instructions + '\nUpdated.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)
  interruptUpdate(cwd, 'claude', 'publication')
  const former = join(cwd, '.claude/skills/review-check')
  expect(readFileSync(join(former, 'SKILL.md'), 'utf8')).toBe(updated)
  selectProjectHosts(cwd, ['codex'])
  const result = run(cwd, 'sync')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Recovered recorded skill publication')
  expect(result.stdout).toContain('Removed obsolete skill copy')
  expect(existsSync(former)).toBe(false)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('sync reports and drops a linked obsolete route while preserving its target', () => {
  const cwd = fixture()
  const other = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)
  const linked = join(cwd, '.claude/skills/review-check')
  const authored = localSkill(other)
  rmSync(linked, { recursive: true })
  symlinkSync(authored, linked)
  selectProjectHosts(cwd, ['codex'])
  const result = run(cwd, 'sync')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('because its recorded route changed')
  expect(readFileSync(join(linked, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(run(cwd, 'sync').stdout).not.toContain('its recorded route changed')
})

test('enforces the 512-file and 16 MiB bundle limits and restores an at-limit cache', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  for (let index = 0; index < 510; index++)
    writeFileSync(join(source, `entry-${index}.txt`), '')
  const asset = join(source, 'font.bin')
  const assetBytes = 16 * 1024 * 1024 - Buffer.byteLength(instructions)
  writeFileSync(asset, Buffer.alloc(assetBytes))
  expect(run(cwd, 'init').code).toBe(0)
  const add = ['skill', 'add', './review-check', '--host', 'codex']
  expect(run(cwd, ...add).code).toBe(0)
  const installed = join(cwd, '.agents/skills/review-check')
  rmSync(installed, { recursive: true })
  expect(run(cwd, 'sync', '--offline').code).toBe(0)
  expect(statSync(join(installed, 'font.bin')).size).toBe(assetBytes)
  writeFileSync(asset, Buffer.alloc(assetBytes + 1))
  expect(run(cwd, ...add).stderr).toContain(
    'Skill exceeds 512 files or 16 MiB.',
  )
  writeFileSync(asset, '')
  writeFileSync(join(source, 'one-too-many'), '')
  expect(run(cwd, ...add).stderr).toContain(
    'Skill exceeds 512 files or 16 MiB.',
  )
})

test('sync retires a verified publication from an interrupted update of a deselected skill', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  interruptUpdate(cwd, 'claude', 'publication')
  writeFileSync(join(cwd, 'atlas.skills.json'), '{"schema":1,"skills":{}}')
  const result = run(cwd, 'sync')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Removed obsolete skill copy')
  expect(existsSync(join(cwd, '.claude/skills/review-check'))).toBe(false)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
})

// Locks were generated by the CLIs at 2360a42 (main) and f06a97c.
test.each(['main', 'f06a97c', 'f06a97c-adopted'])(
  'sync adopts the verified copy recorded by %s and allows an update',
  (version) => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)
    const source = localSkill(cwd)
    writeFileSync(join(source, 'obsolete.md'), 'Legacy resource.\n')
    const lock = readFileSync(
      join(import.meta.dir, 'fixtures', `skill-lock-${version}.json`),
    )
    const { source: provenance, sha256 } = JSON.parse(lock.toString()).skills[
      'review-check'
    ]
    writeFileSync(join(cwd, 'atlas.skills.lock.json'), lock)
    writeFileSync(
      join(cwd, 'atlas.skills.json'),
      '{"schema":1,"skills":{"review-check":{"request":"./review-check","hosts":["claude","codex"]}}}',
    )
    const bases = ['.agents', '.claude'].map((host) =>
      join(cwd, host, 'skills', 'review-check'),
    )
    for (const directory of bases) {
      cpSync(source, directory, { recursive: true })
      writeFileSync(
        join(directory, '.atlas-skill.json'),
        JSON.stringify({ source: provenance, sha256 }) + '\n',
      )
    }
    expect(run(cwd, 'sync').code).toBe(0)
    const upgraded = instructions + '\nVersion two.\n'
    rmSync(join(source, 'obsolete.md'))
    writeFileSync(join(source, 'SKILL.md'), upgraded)
    const updated = run(cwd, 'skill', 'add', './review-check')
    expect(updated.stderr).toBe('')
    expect(updated.stdout.match(/^update:/gm)).toHaveLength(2)
    for (const directory of bases) {
      expect(readFileSync(join(directory, 'SKILL.md'), 'utf8')).toBe(upgraded)
      expect(existsSync(join(directory, 'obsolete.md'))).toBe(false)
    }

    selectProjectHosts(cwd, ['codex'])
    expect(run(cwd, 'sync').stdout).toContain('because it was adopted')
    expect(readFileSync(join(bases[1]!, 'SKILL.md'), 'utf8')).toBe(upgraded)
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

test.skipIf(process.platform !== 'darwin')(
  'native no-replace skill publication keeps a late empty destination',
  async () => {
    const cwd = fixture()
    localSkill(cwd)
    const target = join(cwd, '.claude/skills/review-check')
    let inode: number | undefined
    await expect(
      installSkill(
        cwd,
        './review-check',
        { scope: 'project', hosts: ['claude'] },
        undefined,
        {
          beforeNoReplace(destination) {
            mkdirSync(destination)
            inode = statSync(destination).ino
          },
        },
      ),
    ).rejects.toThrow('already exists')
    expect(inode).toBeDefined()
    expect(statSync(target).ino).toBe(inode!)
    expect(readdirSync(target)).toEqual([])
    expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
    expect(existsSync(join(cwd, 'atlas.skills.lock.json'))).toBe(false)
  },
)

test('atomic file writes report and preserve unexpected files in their temporary directory', () => {
  const cwd = fixture()
  let temporary: string | undefined
  expect(() =>
    replaceFile(join(cwd, 'guide.md'), 'Guide', () => {
      temporary = join(
        cwd,
        readdirSync(cwd).find((name) => name.startsWith('.atlas-write-'))!,
      )
      writeFileSync(join(temporary, 'keep.txt'), 'Keep this.')
    }),
  ).toThrow('Unexpected entries in temporary write directory')
  expect(readdirSync(temporary!)).toEqual(['keep.txt'])
  expect(readFileSync(join(temporary!, 'keep.txt'), 'utf8')).toBe('Keep this.')
})

test.skipIf(process.platform !== 'darwin')(
  'native backup restoration leaves a late destination and retains the backup',
  async () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)
    const options = { scope: 'project' as const, hosts: ['claude' as const] }
    await installSkill(cwd, './review-check', options)
    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
    const target = join(cwd, '.claude/skills/review-check')
    let restore = false
    await expect(
      installSkill(cwd, './review-check', options, undefined, {
        exchange: () => false,
        beforeNoReplace(destination) {
          if (restore) mkdirSync(destination)
          else {
            restore = true
            throw new Error('Interrupted publication')
          }
        },
      }),
    ).rejects.toThrow('already exists')
    expect(readdirSync(target)).toEqual([])
    rmdirSync(target)
    const recovered = run(cwd, 'sync')
    expect(recovered.code).toBe(0)
    expect(recovered.stdout).toContain('Restored interrupted skill backup')
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)
