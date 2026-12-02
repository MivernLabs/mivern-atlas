import { join } from 'node:path'
import { hostname } from 'node:os'
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import {
  createProject,
  prepareInteractiveRules,
  prepareInteractiveUpdate,
} from '../../src/project/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, localSkill, run, interrupt } = skillsSupport

const overlap = 'overlaps skill path'

function profile() {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  return { cwd, home, scope, copy: join(home, '.agents/skills/review-check') }
}

function addSkill(cwd: string, scope: string[]) {
  const added = run(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
    ...scope,
  )

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
}

// Links ~/.claude/CLAUDE.md, a guidance destination, to a file.
function linkClaude(home: string, target: string) {
  mkdirSync(join(home, '.claude'), { recursive: true })
  symlinkSync(target, join(home, '.claude/CLAUDE.md'), 'file')
}

function bytes(folder: string) {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .sort()
      .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  )
}

function refused(result: ReturnType<typeof run>, text = overlap) {
  expect(result.code).toBe(1)
  expect(result.stderr).toContain(text)
}

function journals(root: string, folder: string) {
  const path = join(root, '.atlas', folder)

  return existsSync(path) ? readdirSync(path) : []
}

test('atlas add and update refuse guidance linked into a skill copy', () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  refused(run(cwd, 'add', 'agent-workflow', ...scope))
  refused(run(cwd, 'update', ...scope))

  expect(bytes(copy)).toEqual(before)

  expect(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).not.toContain(
    'agent-workflow',
  )
})

// The removal saved the state without the copy and stopped before it moved
// the copy. Only its journal names the copy.
test('a pending removal journal protects the copy it holds', () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterWrite: () => process.exit(75) })`,
    home,
  )

  expect(journals(home, 'skill-removals')).toHaveLength(1)

  expect(
    readFileSync(join(home, '.atlas/skill-installs.json'), 'utf8'),
  ).not.toContain('review-check')

  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  refused(run(cwd, 'add', 'agent-workflow', ...scope))
  expect(bytes(copy)).toEqual(before)
})

// The install published the copy and stopped before it saved the install
// record, so only its journal names the copy.
test('a pending install journal protects its published copy on every run', () => {
  const { cwd, home, scope, copy } = profile()

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["codex"] }, undefined, { rename: (from, to) => { require("node:fs").renameSync(from, to); process.exit(75) } })`,
    home,
  )

  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  expect(existsSync(join(home, '.atlas/skill-installs.json'))).toBe(false)
  const pending = journals(home, 'skill-transactions')
  expect(pending).toHaveLength(1)
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  for (const attempt of [
    run(cwd, 'add', 'agent-workflow', ...scope),
    run(cwd, 'add', 'agent-workflow', ...scope),
  ])
    refused(attempt)

  expect(journals(home, 'skill-transactions')).toEqual(pending)
  expect(bytes(copy)).toEqual(before)
})

// Removal deletes staged files in reverse order, so the interruption after
// the first deletion keeps SKILL.md, which sorts before notes.md.
test('guidance that leads into a removal staging folder is refused', () => {
  const { cwd, home, scope } = profile()
  writeFileSync(join(cwd, 'review-check/notes.md'), 'Notes.\n')
  addSkill(cwd, scope)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterRemove: () => process.exit(75) })`,
    home,
  )

  const base = join(home, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  const staged = join(base, stage!, 'previous/SKILL.md')
  expect(existsSync(staged)).toBe(true)
  linkClaude(home, staged)
  const before = readFileSync(staged, 'utf8')

  refused(run(cwd, 'add', 'agent-workflow', ...scope))
  refused(run(cwd, 'sync', ...scope))
  expect(readFileSync(staged, 'utf8')).toBe(before)
})

// The user moved ~/.agents and linked it back, so the recorded copy path
// now resolves to the moved folder.
test('guidance that points at a moved host folder is refused', () => {
  const { cwd, home, scope } = profile()
  addSkill(cwd, scope)
  const moved = join(home, 'moved-agents')
  renameSync(join(home, '.agents'), moved)
  symlinkSync(moved, join(home, '.agents'), 'dir')
  const file = join(moved, 'skills/review-check/SKILL.md')
  linkClaude(home, file)
  const before = readFileSync(file, 'utf8')

  refused(run(cwd, 'add', 'agent-workflow', ...scope))
  expect(readFileSync(file, 'utf8')).toBe(before)
})

// ~/.agents/skills led to ~/old-skills when Atlas installed the copy, and the
// user then pointed it at ~/new-skills, which holds a copy of the folder.
test.each(['old-skills', 'new-skills'])(
  'guidance into %s after the skills link moved is refused',
  (target) => {
    const { cwd, home, scope } = profile()
    const link = join(home, '.agents/skills')
    mkdirSync(join(home, '.agents'))
    mkdirSync(join(home, 'old-skills'))
    symlinkSync(join(home, 'old-skills'), link, 'dir')
    addSkill(cwd, scope)

    cpSync(join(home, 'old-skills'), join(home, 'new-skills'), {
      recursive: true,
    })

    rmSync(link)
    symlinkSync(join(home, 'new-skills'), link, 'dir')
    const file = join(home, target, 'review-check/SKILL.md')
    linkClaude(home, file)
    const before = readFileSync(file, 'utf8')

    refused(run(cwd, 'add', 'agent-workflow', ...scope))
    expect(readFileSync(file, 'utf8')).toBe(before)
  },
)

// A link that leads to a missing path does not stop the write. The set
// holds the link and the path it leads to instead.
test('a dangling link at a recorded copy path lets guidance elsewhere be written', () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  rmSync(copy, { recursive: true })
  symlinkSync(join(home, 'missing'), copy, 'dir')

  const added = run(cwd, 'add', 'agent-workflow', ...scope)
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(lstatSync(copy).isSymbolicLink()).toBe(true)
})

// The copy path became a link to a guidance path that does not exist yet,
// so writing the guidance would create the file the link leads to.
test.each([
  ['add', 'equals', '.claude/CLAUDE.md'],
  ['add', 'contains', '.claude'],
  ['update', 'equals', '.claude/CLAUDE.md'],
  ['update', 'contains', '.claude'],
])(
  'atlas %s refuses guidance that %s the missing target of a link at a copy path',
  (command, _, target) => {
    const { cwd, home, scope, copy } = profile()
    addSkill(cwd, scope)
    const manifest = join(home, '.atlas/atlas.json')

    writeFileSync(
      manifest,
      JSON.stringify({
        ...JSON.parse(readFileSync(manifest, 'utf8')),
        hosts: ['claude', 'codex'],
      }),
    )

    if (target === '.claude/CLAUDE.md') mkdirSync(join(home, '.claude'))

    rmSync(copy, { recursive: true })
    symlinkSync(join(home, target), copy, target === '.claude' ? 'dir' : 'file')

    const args = command === 'add' ? ['add', 'agent-workflow'] : ['update']
    refused(run(cwd, ...args, ...scope))
    expect(existsSync(join(home, '.claude/CLAUDE.md'))).toBe(false)
  },
)

// The user replaced the copy path of an interrupted removal with a link that
// Atlas cannot follow: to a missing path, to itself, or through a file.
// Sync finishes the removal and leaves the link, as before.
const brokenLinks = {
  'to a missing path': (home: string) => join(home, 'missing'),
  'to itself': (_: string, copy: string) => copy,
  'through a file': (home: string) => {
    writeFileSync(join(home, 'afile'), 'A file.\n')

    return join(home, 'afile/sub')
  },
}

test.each(
  ['afterWrite', 'afterRemove'].flatMap((hook) =>
    Object.keys(brokenLinks).map((kind) => [hook, kind]),
  ),
)(
  'sync finishes a removal interrupted at %s when the copy path is a link %s',
  (hook, kind) => {
    const { cwd, home, scope, copy } = profile()
    writeFileSync(join(cwd, 'review-check/notes.md'), 'Notes.\n')
    addSkill(cwd, scope)

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { ${hook}: () => process.exit(75) })`,
      home,
    )

    rmSync(copy, { recursive: true, force: true })
    const target = brokenLinks[kind as keyof typeof brokenLinks](home, copy)
    symlinkSync(target, copy, 'dir')

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(0)
    expect(journals(home, 'skill-removals')).toEqual([])
    expect(lstatSync(copy).isSymbolicLink()).toBe(true)
    expect(run(cwd, 'add', 'agent-workflow', ...scope).code).toBe(0)
  },
)

// Mode bits do not deny access on Windows or to root.
const modesIgnored = process.platform === 'win32' || process.getuid?.() === 0

test.skipIf(modesIgnored)(
  'a folder Atlas cannot search on a recorded route stops the guidance write',
  () => {
    const { cwd, home, scope, copy } = profile()
    addSkill(cwd, scope)
    const skills = join(home, '.agents/skills')
    chmodSync(skills, 0)

    try {
      refused(
        run(cwd, 'add', 'agent-workflow', ...scope),
        `Atlas cannot resolve skill path ${shownPath(copy)} (EACCES). Give Atlas access to every folder along that path, then rerun.`,
      )
    } finally {
      chmodSync(skills, 0o755)
    }

    expect(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).not.toContain(
      'agent-workflow',
    )
  },
)

function interruptedProject() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const [name] = journals(cwd, 'skill-transactions')

  return { cwd, record: join(cwd, '.atlas/skill-transactions', name!) }
}

test.each([
  [
    'malformed',
    ({ record }: { record: string }) => writeFileSync(record, '{}\n'),
    'Cannot verify skill transaction record',
  ],
  [
    'in the wrong folder',
    ({ cwd, record }: { cwd: string; record: string }) => {
      mkdirSync(join(cwd, '.atlas/skill-removals'), { recursive: true })
      renameSync(record, record.replace('skill-transactions', 'skill-removals'))
    },
    'is in the wrong folder',
  ],
  [
    'naming another staging folder',
    ({ record }: { record: string }) => {
      const journal = JSON.parse(readFileSync(record, 'utf8'))
      journal.staging = journal.staging.replace(/\.[^.]+$/, '.other')
      writeFileSync(record, JSON.stringify(journal))
    },
    'Unexpected paths in skill transaction',
  ],
])('a journal %s stops sync and atlas add', (_, damage, message) => {
  const journal = interruptedProject()
  damage(journal)

  refused(run(journal.cwd, 'sync'), message)
  refused(run(journal.cwd, 'add', 'agent-workflow'), message)

  expect(readFileSync(join(journal.cwd, 'atlas.json'), 'utf8')).not.toContain(
    'agent-workflow',
  )
})

test('atlas add reports a skill write lock that another process holds', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const lock = join(cwd, '.atlas/.skill-write-lock')
  mkdirSync(lock)

  writeFileSync(
    join(lock, 'owner.json'),
    JSON.stringify({
      pid: process.pid,
      host: hostname(),
      started: new Date().toISOString(),
    }),
  )

  refused(run(cwd, 'add', 'agent-workflow'), 'Atlas has a skill write lock.')

  expect(readFileSync(join(cwd, 'atlas.json'), 'utf8')).not.toContain(
    'agent-workflow',
  )

  expect(existsSync(join(cwd, '.atlas/.write-lock'))).toBe(false)
  expect(existsSync(lock)).toBe(true)
})

// A removal that stopped before it recorded its staging folder leaves a
// journal that recovery only drops. Its staging folder may hold anything,
// so guidance that leads into it is still refused.
test('guidance that leads into the staging folder of a dropped journal is refused', () => {
  const { cwd, home, scope } = profile()
  addSkill(cwd, scope)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterStaging: () => process.exit(75) })`,
    home,
  )

  const base = join(home, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  const notes = join(base, stage!, 'notes.md')
  writeFileSync(notes, 'My notes.\n')
  linkClaude(home, notes)

  refused(run(cwd, 'add', 'agent-workflow', ...scope))
  refused(run(cwd, 'sync', ...scope))
  expect(readFileSync(notes, 'utf8')).toBe('My notes.\n')
})

// The host link leads to the staged copy after the move. A missing recorded
// host folder stops recovery first. When that folder is still readable, the
// guidance guard protects the staged copy through the retargeted host link.
test.each(['host folder', 'staging folder'])(
  'guidance into a staged copy is refused after moving the %s',
  (kind) => {
    const { cwd, home, scope } = profile()
    const link = join(home, '.agents/skills')
    const recorded = join(home, 'old-skills')
    const moved = join(home, 'new-skills')
    mkdirSync(join(home, '.agents'))
    mkdirSync(recorded)
    symlinkSync(recorded, link, 'dir')
    writeFileSync(join(cwd, 'review-check/notes.md'), 'Notes.\n')
    addSkill(cwd, scope)

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterRemove: () => process.exit(75) })`,
      home,
    )

    const [stage] = readdirSync(recorded).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    if (kind === 'host folder') {
      renameSync(recorded, moved)
    } else {
      mkdirSync(moved)
      renameSync(join(recorded, stage!), join(moved, stage!))
    }

    rmSync(link)
    symlinkSync(moved, link, 'dir')

    const staged = join(moved, stage!, 'previous/SKILL.md')
    expect(existsSync(staged)).toBe(true)
    linkClaude(home, staged)
    const before = readFileSync(staged, 'utf8')
    const removalRecords = journals(home, 'skill-removals')
    expect(removalRecords).toHaveLength(1)

    refused(
      run(cwd, 'add', 'agent-workflow', ...scope),
      kind === 'host folder'
        ? `That link no longer leads to ${shownPath(recorded)}.`
        : overlap,
    )

    expect(readFileSync(staged, 'utf8')).toBe(before)
    expect(journals(home, 'skill-removals')).toEqual(removalRecords)
  },
)

// Each guidance writer and preview plans through writePlan, which refuses
// the overlap before it writes anything.
test.each<[string[], string[]]>([
  [['init'], []],
  [['remove', 'agent-workflow'], []],
  [['source', 'add', 'team', './catalog'], []],
  [['update', 'agent-workflow'], []],
  [['update', '--dry-run'], []],
  [['rules', 'disable', 'agent-workflow', 'Verification'], []],
  [
    ['rules', 'enable', 'agent-workflow', 'Verification'],
    ['rules', 'disable', 'agent-workflow', 'Verification'],
  ],
  [['sync', '--dry-run'], []],
])('atlas %p refuses guidance linked into a skill copy', (command, setup) => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  mkdirSync(join(cwd, 'catalog'))
  expect(run(cwd, 'add', 'agent-workflow', ...scope).code).toBe(0)

  // Enabling a section writes only after the section was disabled.
  if (setup.length > 0) expect(run(cwd, ...setup, ...scope).code).toBe(0)

  const manifest = readFileSync(join(home, '.atlas/atlas.json'), 'utf8')
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  refused(run(cwd, ...command, ...scope))
  expect(bytes(copy)).toEqual(before)
  expect(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).toBe(manifest)
})

// A personal lock from before 0.2.0 lists the routes it installed, and this
// machine has no install record for them.
test('a route that only the skill lock names protects its copy', () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  const lock = join(home, '.atlas/atlas.skills.lock.json')
  const data = JSON.parse(readFileSync(lock, 'utf8'))

  data.skills['review-check'].paths = [
    {
      requested: '.agents/skills/review-check',
      destination: '.agents/skills/review-check',
    },
  ]

  writeFileSync(lock, JSON.stringify(data))
  rmSync(join(home, '.atlas/skill-installs.json'))
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  refused(run(cwd, 'add', 'agent-workflow', ...scope))
  expect(bytes(copy)).toEqual(before)
})

// A dry run reads the skill paths without the skill lock, so a running
// skill command does not block it.
test.each([[['sync', '--dry-run']], [['update', '--dry-run']]])(
  'atlas %p runs while another process holds the skill write lock',
  (command) => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)
    const lock = join(cwd, '.atlas/.skill-write-lock')
    mkdirSync(lock)

    writeFileSync(
      join(lock, 'owner.json'),
      JSON.stringify({
        pid: process.pid,
        host: hostname(),
        started: new Date().toISOString(),
      }),
    )

    const result = run(cwd, ...command)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
  },
)

// atlas rules -i writes guidance through the same plan once the user picks a
// change, so a section turned off there is refused too.
test('atlas rules -i refuses guidance linked into a skill copy', async () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  expect(run(cwd, 'add', 'agent-workflow', ...scope).code).toBe(0)
  const manifest = readFileSync(join(home, '.atlas/atlas.json'), 'utf8')
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  const session = await prepareInteractiveRules(
    createProject(cwd, 'user', home),
    undefined,
  )

  const choices = session.groups.flatMap(({ sections }) => sections)
  const kept = new Set(choices.filter(({ checked }) => checked).slice(1))

  await expect(session.apply(kept)).rejects.toThrow(overlap)
  expect(bytes(copy)).toEqual(before)
  expect(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).toBe(manifest)
})

// atlas update -i writes guidance through the same plan once the user picks
// an update.
test('atlas update -i refuses guidance linked into a skill copy', async () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  expect(run(cwd, 'add', 'core@1.0.0', ...scope).code).toBe(0)
  const manifest = readFileSync(join(home, '.atlas/atlas.json'), 'utf8')
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  const session = await prepareInteractiveUpdate(
    createProject(cwd, 'user', home),
    {},
  )

  expect(session.updates.length).toBeGreaterThan(0)

  await expect(
    session.apply(new Set(session.updates), undefined),
  ).rejects.toThrow(overlap)

  expect(bytes(copy)).toEqual(before)
  expect(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).toBe(manifest)
})

// atlas init creates personal.md and a Claude bridge only after its plan
// passes, so a refused plan leaves no new file behind.
test('atlas init refuses before it creates a missing personal.md', () => {
  const { cwd, home, scope, copy } = profile()
  addSkill(cwd, scope)
  const rules = join(home, '.atlas/rules/personal.md')
  rmSync(rules)
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  refused(run(cwd, 'init', ...scope))
  expect(existsSync(rules)).toBe(false)
  expect(bytes(copy)).toEqual(before)
})

// A copy path that became a link through a missing folder back to the home
// names no single path on POSIX, so guidance elsewhere in the home is still
// written. Windows reads ".." as text, so there the link leads to the home.
test.skipIf(process.platform === 'win32')(
  'a copy link through a missing folder does not block guidance in the home',
  () => {
    const { cwd, home, scope, copy } = profile()
    addSkill(cwd, scope)
    const manifest = join(home, '.atlas/atlas.json')

    writeFileSync(
      manifest,
      JSON.stringify({
        ...JSON.parse(readFileSync(manifest, 'utf8')),
        hosts: ['claude', 'codex'],
      }),
    )

    rmSync(copy, { recursive: true })
    symlinkSync('../../gone/..', copy, 'dir')

    const added = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)

    expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf8')).toContain(
      'agent-workflow',
    )
  },
)

// Windows reads ".." in a link target as text, so a copy link to
// "..\..\.codex\new\.." leads to ~\.codex even while that folder is missing.
// The Codex guidance file there would land inside the copy.
test.skipIf(process.platform !== 'win32')(
  'a Windows copy link through a missing folder protects the folder it names',
  () => {
    const { cwd, home, scope, copy } = profile()
    addSkill(cwd, scope)
    const manifest = join(home, '.atlas/atlas.json')

    writeFileSync(
      manifest,
      JSON.stringify({
        ...JSON.parse(readFileSync(manifest, 'utf8')),
        hosts: ['codex'],
      }),
    )

    rmSync(copy, { recursive: true })
    rmSync(join(home, '.codex'), { recursive: true, force: true })
    symlinkSync('..\\..\\.codex\\new\\..', copy, 'dir')

    refused(run(cwd, 'add', 'agent-workflow', ...scope))
    expect(existsSync(join(home, '.codex/AGENTS.md'))).toBe(false)

    // Windows itself collapses the "..": with ~\.codex present and
    // ~\.codex\new still missing, the link leads to ~\.codex.
    const codex = join(home, '.codex')
    mkdirSync(codex)

    try {
      expect(realpathSync.native(copy)).toBe(realpathSync.native(codex))
    } finally {
      rmSync(codex, { recursive: true })
    }
  },
)
