import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { afterEach, expect, test } from 'bun:test'

import { version } from '../package.json'
import { parseManifest } from '../src/manifest/index.ts'
import { directory, removeFixtures } from './support/homes.ts'

const cli = join(import.meta.dir, '..', 'src', 'cli.ts')
const root = process.getuid?.() === 0

afterEach(removeFixtures)

// Files written by main (27b74bd) for a home given as links/deeper/h, which
// links to real/h. The commands ran from links/deeper/x:
//   atlas init; atlas source add personal ./catalog;
//   atlas add personal/habits; atlas skill add personal/notes@1.0.0 --host codex
// main read the guidance source from the written home (links/deeper/x/catalog)
// and the skill's catalog from the resolved home (real/x/catalog).
const main = {
  neither: `{
  "schema": 1,
  "packs": {},
  "sources": {
    "personal": "../x/catalog"
  }
}
`,
  guidance: `{
  "schema": 1,
  "sources": {
    "personal": "../x/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }
}
`,
  skills: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "request": "personal/notes@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true
    }
  }
}
`,
  skillLock: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "source": "catalog:../x/catalog:notes/skills/notes-check",
      "revision": "1.0.0",
      "sha256": "3084326f9ababd69958e37e13384744a68cb27773402e1bc5bb71e113e797877",
      "cache": "7faa7e504e48db33406304af2f667cca4498b33483fa58b0fb43fc28633283a1",
      "selection": "f5361e3855036da0f23e8c0f4c89a0ae1f9dc12e51136e2243db445427aaf674"
    }
  }
}
`,
  // The same commands with the link on the parent folder: links -> real, home links/h.
  parent: `{
  "schema": 1,
  "sources": {
    "personal": "../../real/x/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }
}
`,
}

function put(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

// The folders main used for the fixtures above.
function layout(files: { manifest: string; skills?: boolean }) {
  const base = directory('atlas-schema-')
  const real = join(base, 'real/h')
  const link = join(base, 'links/deeper/h')
  mkdirSync(join(real, '.codex'), { recursive: true })
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(real, link, 'dir')
  const written = join(base, 'links/deeper/x/catalog')
  const resolved = join(base, 'real/x/catalog')
  put(join(written, 'habits/1.0.0.md'), '# Written habits\n')
  put(
    join(resolved, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )
  put(
    join(resolved, 'notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes fixture.\n---\n\nBody.\n',
  )
  const state = join(real, '.atlas')
  put(join(state, 'atlas.json'), files.manifest)
  if (files.skills) {
    put(join(state, 'atlas.skills.json'), main.skills)
    put(join(state, 'atlas.skills.lock.json'), main.skillLock)
  }
  return {
    base,
    real,
    link,
    written,
    resolved,
    state,
    manifest: join(state, 'atlas.json'),
  }
}

function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: {
        ...process.env,
        PATH: '',
        CODEX_HOME: '',
        COPILOT_HOME: '',
        ...env,
      },
    })
    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }
}

test('an unknown manifest schema names the supported versions', () => {
  expect(() => parseManifest('{"schema":3,"packs":{}}', 'atlas.json')).toThrow(
    'atlas.json must have schema 1 or 2 and a packs object.',
  )
})

test.each([
  ['only other versions', '2.0.0', '# Resolved habits two\n'],
  ['an identical copy', '1.0.0', '# Written habits\n'],
  ['different content at the same version', '1.0.0', '# Resolved habits\n'],
])(
  'a schema 1 guidance source reads as main did when the resolved reading holds %s',
  (_, version, text) => {
    const { base, real, link, resolved, manifest } = layout({
      manifest: main.guidance,
    })
    put(join(resolved, `habits/${version}.md`), text)
    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]
    const synced = run('sync', ...scope)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)
    expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
      '# Written habits',
    )
    expect(readFileSync(manifest, 'utf8')).toBe(main.guidance)
    const doctor = run('doctor', ...scope)
    expect(doctor.code).toBe(0)
    expect(readFileSync(manifest, 'utf8')).toBe(main.guidance)
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')
    expect(update.stdout).toContain(
      'Selected packs are current in the configured sources.',
    )
    expect(
      JSON.parse(readFileSync(manifest, 'utf8')).packs['personal/habits']
        .version,
    ).toBe('1.0.0')
    expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
      '# Written habits',
    )
    expect(run('doctor', ...scope).code).toBe(0)
  },
)

test('a schema 2 route that leaves the home after normalizing reads from the resolved home', () => {
  const { base, real, link, resolved } = layout({
    manifest: '{"schema":2,"sources":{"personal":"./../x/catalog"},"packs":{}}',
  })
  put(join(resolved, 'habits/1.0.0.md'), '# Resolved habits\n')
  const added = runner(base)(
    'add',
    'personal/habits',
    '--scope',
    'user',
    '--home',
    link,
  )
  expect(added.stderr).toBe('')
  const guidance = readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')
  expect(guidance).toContain('# Resolved habits')
  expect(guidance).not.toContain('# Written habits')
})

test.skipIf(root)(
  'a permission error affects only the folder Atlas reads',
  () => {
    const { base, real, link } = layout({ manifest: main.guidance })
    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]
    // Schema 1 reads guidance from the written home, so the resolved reading is never probed.
    chmodSync(join(base, 'real/x'), 0)
    try {
      const synced = run('sync', ...scope)
      expect(synced.stderr).toBe('')
      expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
        '# Written habits',
      )
    } finally {
      chmodSync(join(base, 'real/x'), 0o755)
    }
    chmodSync(join(base, 'links/deeper/x'), 0)
    try {
      const refused = run('sync', ...scope)
      expect(refused.code).toBe(1)
      expect(refused.stderr).toContain('EACCES')
    } finally {
      chmodSync(join(base, 'links/deeper/x'), 0o755)
    }
  },
)

const upgraded = (route: string, packs: string) => `{
  "schema": 2,
  "sources": {
    "personal": "${route}"
  },
  "packs": ${packs}
}
`
const habitsPin = `{
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }`

test.each([
  [
    'no pin or skill',
    main.neither,
    false,
    upgraded('../../links/deeper/x/catalog', '{}'),
  ],
  [
    'only guidance pins',
    main.guidance,
    false,
    upgraded('../../links/deeper/x/catalog', habitsPin),
  ],
  ['only skills', main.neither, true, upgraded('../x/catalog', '{}')],
] as const)(
  'writing a schema 1 manifest whose source has %s upgrades it to schema 2',
  (_, manifestText, skills, expected) => {
    const { base, real, link, state, manifest } = layout({
      manifest: manifestText,
      skills,
    })
    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')
    expect(update.code).toBe(0)
    expect(readFileSync(manifest, 'utf8')).toBe(expected)
    rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
    const synced = run('sync', ...scope)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)
    if (manifestText === main.guidance)
      expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
        '# Written habits',
      )
    if (skills)
      expect(
        readFileSync(join(real, '.agents/skills/notes-check/SKILL.md'), 'utf8'),
      ).toContain('Notes fixture.')
    expect(run('doctor', ...scope).code).toBe(0)
  },
)

test('writing a schema 1 manifest whose source names one place in both readings keeps the route', () => {
  const base = directory('atlas-schema-parent-')
  mkdirSync(join(base, 'real/h/.codex'), { recursive: true })
  symlinkSync(join(base, 'real'), join(base, 'links'), 'dir')
  put(join(base, 'real/x/catalog/habits/1.0.0.md'), '# Written habits\n')
  const manifest = join(base, 'real/h/.atlas/atlas.json')
  put(manifest, main.parent)
  const update = runner(base)(
    'update',
    '--scope',
    'user',
    '--home',
    join(base, 'links/h'),
  )
  expect(update.stderr).toBe('')
  expect(readFileSync(manifest, 'utf8')).toBe(
    upgraded('../../real/x/catalog', habitsPin),
  )
})

test('an instruction file linked to itself stops sync as on main', () => {
  const home = directory('atlas-home-')
  const cwd = directory('atlas-cwd-')
  put(
    join(home, '.atlas/atlas.json'),
    '{"schema":1,"packs":{},"hosts":["codex"]}',
  )
  mkdirSync(join(home, '.codex'))
  symlinkSync('AGENTS.override.md', join(home, '.codex/AGENTS.override.md'))
  const synced = runner(cwd)('sync', '--scope', 'user', '--home', home)
  expect(synced.code).toBe(1)
  expect(synced.stderr).toContain('ELOOP')
})

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const alias = (route: string) => `local-${hash(route).slice(0, 12)}`

// More files written by main (27b74bd), from the generator noted above with
// these additions: a notes pack with two skills, a second written and resolved
// catalog pair under y, and a direct descriptor under x/direct.
//   two: source add personal ./catalog (from x) and team ./catalog (from y);
//        add personal/habits; add team/rules;
//        skill add personal/notes@1.0.0 --name notes-check --host codex;
//        skill add team/tools@1.0.0 --host codex
//   direct: add ./direct/plans/1.0.0.json (from x)
const main5 = {
  twoManifest: `{
  "schema": 1,
  "sources": {
    "personal": "../x/catalog",
    "team": "../y/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    },
    "team/rules": {
      "version": "1.0.0",
      "sha256": "a73a3dbb8a1a2337886a8cf82b36d99c7477552540e6c5596dd280bbef17da09"
    }
  }
}
`,
  twoSkills: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "request": "personal/notes@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true,
      "name": "notes-check"
    },
    "tools-check": {
      "request": "team/tools@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true
    }
  }
}
`,
  twoLock: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "source": "catalog:../x/catalog:notes/skills/notes-check",
      "revision": "1.0.0",
      "sha256": "3084326f9ababd69958e37e13384744a68cb27773402e1bc5bb71e113e797877",
      "cache": "7faa7e504e48db33406304af2f667cca4498b33483fa58b0fb43fc28633283a1",
      "selection": "97c8c02777143ef1dbbbc6ebbfaad30265632802154a5c623077839933c5ac88"
    },
    "tools-check": {
      "source": "catalog:../y/catalog:tools/skills/tools-check",
      "revision": "1.0.0",
      "sha256": "d9b84c50ab8494f757a561ac7d2d047c0e65a13660585c36485e8f97a2775512",
      "cache": "cee2a85e9257f391f9566bb1aa98ac0c67f9d293bb4d53f3584b1b335c38b512",
      "selection": "dce13a928fa206e029e93e54ac3cbb2e77ad1845b3f4a95e4c891cf89d0d5d47"
    }
  }
}
`,
  direct: `{
  "schema": 1,
  "packs": {
    "local-518e08c8dd1a/plans": {
      "version": "1.0.0",
      "sha256": "2b3e5226fa2ffa3109c95b377cea198f35063ca9faec25b46803f8042f2502f8"
    }
  },
  "sources": {
    "local-518e08c8dd1a": "../x/direct"
  }
}
`,
}

function layout5(manifest: string, skills?: string, lock?: string) {
  const base = directory('atlas-schema5-')
  const real = join(base, 'real/h')
  const link = join(base, 'links/deeper/h')
  mkdirSync(join(real, '.codex'), { recursive: true })
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(real, link, 'dir')
  put(
    join(base, 'links/deeper/x/catalog/habits/1.0.0.md'),
    '# Written habits\n',
  )
  put(
    join(base, 'real/x/catalog/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"},{"kind":"skill","path":"skills/notes-extra"}]}',
  )
  put(
    join(base, 'real/x/catalog/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes fixture.\n---\n\nBody.\n',
  )
  put(
    join(base, 'real/x/catalog/notes/skills/notes-extra/SKILL.md'),
    '---\nname: notes-extra\ndescription: Extra fixture.\n---\n\nBody.\n',
  )
  put(join(base, 'links/deeper/y/catalog/rules/1.0.0.md'), '# Written rules\n')
  put(
    join(base, 'real/y/catalog/tools/1.0.0.json'),
    '{"schema":1,"name":"tools","version":"1.0.0","resources":[{"kind":"skill","path":"skills/tools-check"}]}',
  )
  put(
    join(base, 'real/y/catalog/tools/skills/tools-check/SKILL.md'),
    '---\nname: tools-check\ndescription: Tools fixture.\n---\n\nBody.\n',
  )
  put(
    join(base, 'links/deeper/x/direct/plans/1.0.0.json'),
    '{"schema":1,"name":"plans","version":"1.0.0","resources":[{"kind":"instructions","path":"one.md"}]}',
  )
  put(join(base, 'links/deeper/x/direct/plans/one.md'), '# Plans one\n')
  const state = join(real, '.atlas')
  put(join(state, 'atlas.json'), manifest)
  if (skills) put(join(state, 'atlas.skills.json'), skills)
  if (lock) put(join(state, 'atlas.skills.lock.json'), lock)
  return { base, real, link, state, scope: ['--scope', 'user', '--home', link] }
}

const read = (path: string) => readFileSync(path, 'utf8')

function syncedAfterConversion(
  real: string,
  state: string,
  run: ReturnType<typeof runner>,
  scope: string[],
) {
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(run('doctor', ...scope).code).toBe(0)
  expect(existsSync(join(real, '.claude'))).toBe(false)
  return synced
}

test('after an upgrade a direct source keeps its name, and add and remove work with it', () => {
  const { base, real, state, scope } = layout5(main5.direct)
  put(
    join(base, 'links/deeper/x/direct/plans/2.0.0.json'),
    '{"schema":1,"name":"plans","version":"2.0.0","resources":[{"kind":"instructions","path":"two.md"}]}',
  )
  put(join(base, 'links/deeper/x/direct/plans/two.md'), '# Plans two\n')
  const run = runner(join(base, 'links/deeper/x'))
  expect(run('update', ...scope).code).toBe(0)
  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    'local-518e08c8dd1a': '../../links/deeper/x/direct',
  })
  // The name shown in atlas.json selects the next version and removes the pack.
  const bumped = run('add', 'local-518e08c8dd1a/plans@2.0.0', ...scope)
  expect(bumped.stderr).toBe('')
  expect(
    JSON.parse(read(join(state, 'atlas.json'))).packs[
      'local-518e08c8dd1a/plans'
    ].version,
  ).toBe('2.0.0')
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Plans two')
  // The accepted cost: a direct add of the folder now stores a new route string,
  // so it registers its own generated source next to the old one, and says so.
  const twin = alias('../../links/deeper/x/direct')
  const added = run('add', './direct/plans/2.0.0.json', ...scope)
  expect(added.stderr).toBe('')
  expect(added.stdout).toContain(
    `Pack plans is now selected from both local-518e08c8dd1a and ${twin}, which name the same folder. ` +
      `Run atlas remove local-518e08c8dd1a/plans ${scope.join(' ')} to keep only the new source.`,
  )
  expect(
    Object.keys(JSON.parse(read(join(state, 'atlas.json'))).sources),
  ).toEqual(['local-518e08c8dd1a', twin])
  // Adding it again reuses the new source and still warns while the old one selects the pack.
  expect(run('add', './direct/plans/2.0.0.json', ...scope).stdout).toContain(
    `Pack plans is now selected from both local-518e08c8dd1a and ${twin}`,
  )
  const doctor = run('doctor', ...scope, '--json')
  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      message: expect.stringContaining(
        'Pack plans is selected from both local-518e08c8dd1a and',
      ),
    }),
  )
  const removed = run('remove', 'local-518e08c8dd1a/plans', ...scope)
  expect(removed.stderr).toBe('')
  expect(
    Object.keys(JSON.parse(read(join(state, 'atlas.json'))).packs),
  ).toEqual([`${twin}/plans`])
})

test("a direct descriptor's next version through a linked temp folder replaces its pin in a project", () => {
  const project = directory('atlas-project-')
  // Spell the catalog through a link to a temp folder, as /tmp is on macOS.
  const real = directory('atlas-direct-')
  const spelled = join(directory('atlas-direct-link-'), 'tmp')
  symlinkSync(real, spelled, 'dir')
  {
    for (const [version, text] of [
      ['1.0.0', '# Notes one\n'],
      ['2.0.0', '# Notes two\n'],
    ] as const) {
      put(
        join(spelled, `notes/${version}.json`),
        JSON.stringify({
          schema: 1,
          name: 'notes',
          version,
          resources: [{ kind: 'instructions', path: `${version}.md` }],
        }),
      )
      put(join(spelled, `notes/${version}.md`), text)
    }
    const run = runner(project)
    expect(run('init').code).toBe(0)
    expect(run('add', join(spelled, 'notes/1.0.0.json')).code).toBe(0)
    const bumped = run('add', join(spelled, 'notes/2.0.0.json'))
    expect(bumped.stderr).toBe('')
    const manifest = JSON.parse(read(join(project, 'atlas.json')))
    expect(Object.keys(manifest.sources)).toHaveLength(1)
    expect(Object.values(manifest.sources)).toEqual([
      relative(project, spelled).split('\\').join('/'),
    ])
    const agents = read(join(project, 'AGENTS.md'))
    expect(agents).toContain('# Notes two')
    expect(agents).not.toContain('# Notes one')
  }
})

test.each(['shared by guidance and skills', 'used only by skills'])(
  'an absolute schema 1 source %s has one reading',
  (use) => {
    const { base, real, link, state } = layout({ manifest: '{}' })
    const catalog = join(base, 'real/x/catalog')
    put(join(catalog, 'habits/1.0.0.md'), '# Shared habits\n')
    const pin = hash('# Shared habits')
    writeFileSync(
      join(state, 'atlas.json'),
      JSON.stringify({
        schema: 1,
        sources: { team: catalog },
        packs: use.startsWith('shared')
          ? { 'team/habits': { version: '1.0.0', sha256: pin } }
          : {},
      }),
    )
    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]
    expect(
      run('skill', 'add', 'team/notes@1.0.0', ...scope, '--host', 'codex').code,
    ).toBe(0)
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')
    expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
      team: '../x/catalog',
    })
    syncedAfterConversion(real, state, run, scope)
    if (use.startsWith('shared'))
      expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Shared habits')
    expect(read(join(real, '.agents/skills/notes-check/SKILL.md'))).toContain(
      'Notes fixture.',
    )
  },
)

test.each(['project', 'user'])(
  'a %s source through a link outside the home keeps the link in its route',
  (scopeName) => {
    const base = directory('atlas-current-')
    put(join(base, 'v1/habits/1.0.0.md'), '# Habits v1\n')
    put(join(base, 'v2/habits/1.0.0.md'), '# Habits v1\n')
    put(join(base, 'v2/habits/2.0.0.md'), '# Habits v2\n')
    symlinkSync('v1', join(base, 'current'), 'dir')
    const work = join(base, 'work')
    mkdirSync(work)
    const home = join(base, 'home')
    mkdirSync(join(home, '.codex'), { recursive: true })
    const scope =
      scopeName === 'user' ? ['--scope', 'user', '--home', home] : []
    const run = runner(work)
    expect(run('init', ...scope).code).toBe(0)
    expect(run('source', 'add', 'team', '../current', ...scope).code).toBe(0)
    const manifestPath =
      scopeName === 'user'
        ? join(home, '.atlas/atlas.json')
        : join(work, 'atlas.json')
    // main stored the route as typed in a project and relative to the home as written in a profile.
    const expected =
      scopeName === 'user'
        ? relative(home, join(base, 'current'))
        : '../current'
    expect(JSON.parse(read(manifestPath)).sources.team).toBe(expected)
    expect(run('add', 'team/habits', ...scope).code).toBe(0)
    const guidance =
      scopeName === 'user'
        ? join(home, '.codex/AGENTS.md')
        : join(work, 'AGENTS.md')
    expect(read(guidance)).toContain('# Habits v1')
    rmSync(join(base, 'current'))
    symlinkSync('v2', join(base, 'current'), 'dir')
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')
    expect(read(guidance)).toContain('# Habits v2')
  },
)

test('two catalogs whose skill folders are the same place are one skill source', () => {
  const project = directory('atlas-project-')
  put(
    join(project, 'catalog-a/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )
  put(
    join(project, 'catalog-a/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes.\n---\n\nBody.\n',
  )
  mkdirSync(join(project, 'catalog-b'))
  symlinkSync('../catalog-a/notes', join(project, 'catalog-b/notes'), 'dir')
  const run = runner(project)
  expect(run('init').code).toBe(0)
  const manifest = JSON.parse(read(join(project, 'atlas.json')))
  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { a: 'catalog-a', b: 'catalog-b' },
    }),
  )
  expect(run('skill', 'add', 'a/notes@1.0.0', '--host', 'codex').code).toBe(0)
  const again = run('skill', 'add', 'b/notes@1.0.0', '--host', 'codex')
  expect(again.stderr).toBe('')
  expect(again.stdout).toContain('current:')
})

test('a looping CODEX_HOME stops commands without --home and is skipped with one', () => {
  const home = directory('atlas-home-')
  const outside = directory('atlas-outside-')
  const cwd = directory('atlas-cwd-')
  // Without a hosts list Atlas detects Codex by looking at CODEX_HOME.
  put(join(home, '.atlas/atlas.json'), '{"schema":1,"packs":{}}')
  symlinkSync('loop', join(outside, 'loop'))
  const loop = join(outside, 'loop')
  const run = runner(cwd, { HOME: home, CODEX_HOME: loop })
  for (const args of [['init'], ['sync'], ['doctor'], ['hosts']]) {
    const result = run(...args, '--scope', 'user')
    expect(result.code).toBe(1)
    expect(result.stdout + result.stderr).toContain('ELOOP')
  }
  const explicit = run('init', '--scope', 'user', '--home', home)
  expect(explicit.stderr).toBe('')
  expect(explicit.code).toBe(0)
  mkdirSync(join(home, '.codex'))
  expect(run('sync', '--scope', 'user', '--home', home).stdout).toContain(
    `Ignored CODEX_HOME ${loop}`,
  )
})

test("routes that leave the home swap only the prefix shared with the home's spelling", () => {
  // Silverblue keeps homes in var/home and links home to it.
  const silverblue = directory('atlas-silverblue-')
  mkdirSync(join(silverblue, 'var/home/u/.codex'), { recursive: true })
  put(join(silverblue, 'var/home/shared/habits/1.0.0.md'), '# Shared\n')
  symlinkSync('var/home', join(silverblue, 'home'), 'dir')
  // A link elsewhere that points at an ordinary home, and a current link beside one.
  const other = directory('atlas-other-link-')
  mkdirSync(join(other, 'h/.atlas/catalog/habits'), { recursive: true })
  writeFileSync(join(other, 'h/.atlas/catalog/habits/1.0.0.md'), '# Other\n')
  mkdirSync(join(other, 'other'))
  symlinkSync(join(other, 'h'), join(other, 'other/hl'), 'dir')
  symlinkSync('h', join(other, 'current'), 'dir')
  const cases = [
    [join(silverblue, 'home/u'), join(silverblue, 'home/shared'), '../shared'],
    [
      join(other, 'h'),
      join(other, 'other/hl/.atlas/catalog'),
      relative(join(other, 'h'), join(other, 'other/hl/.atlas/catalog')),
    ],
    [
      join(other, 'h'),
      join(other, 'current/.atlas/catalog'),
      relative(join(other, 'h'), join(other, 'current/.atlas/catalog')),
    ],
  ]
  expect(cases[1]![2]).toBe('../other/hl/.atlas/catalog')
  expect(cases[2]![2]).toBe('../current/.atlas/catalog')
  // A linked parent at another depth: links/deep leads to real/a/b. The target
  // shares only links with the home's spelling, so the route climbs the real
  // folders, where main's relative(home, target) would climb the link's spelling.
  const parent = directory('atlas-deep-parent-')
  mkdirSync(join(parent, 'real/a/b/h/.codex'), { recursive: true })
  mkdirSync(join(parent, 'links'))
  symlinkSync(join(parent, 'real/a/b'), join(parent, 'links/deep'), 'dir')
  put(join(parent, 'links/other/habits/1.0.0.md'), '# Other\n')
  const deepHome = join(parent, 'links/deep/h')
  const deepTarget = join(parent, 'links/other')
  const swapped = relative(join(parent, 'real/a/b/h'), deepTarget)
  expect(swapped).toBe('../../../../links/other')
  expect(swapped).not.toBe(relative(deepHome, deepTarget))
  cases.push([deepHome, deepTarget, swapped])
  for (const [home, target, expected] of cases) {
    const run = runner(directory('atlas-cwd-'))
    expect(run('init', '--scope', 'user', '--home', home!).code).toBe(0)
    const added = run(
      'source',
      'add',
      'team',
      target!,
      '--scope',
      'user',
      '--home',
      home!,
    )
    expect(added.stderr).toBe('')
    expect(JSON.parse(read(join(home!, '.atlas/atlas.json'))).sources).toEqual({
      team: expected,
    })
    rmSync(join(home!, '.atlas'), { recursive: true })
  }
})

test('a directory skill re-added as a catalog request records the catalog request', () => {
  const base = directory('atlas-kinds-')
  const project = join(base, 'project')
  put(
    join(base, 'cat/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )
  put(
    join(base, 'cat/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes.\n---\n\nBody.\n',
  )
  mkdirSync(project)
  const run = runner(project)
  expect(run('init').code).toBe(0)
  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...JSON.parse(read(join(project, 'atlas.json'))),
      sources: { team: '../cat' },
    }),
  )
  expect(
    run('skill', 'add', '../cat/notes/skills/notes-check', '--host', 'codex')
      .code,
  ).toBe(0)
  const added = run('skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(
    JSON.parse(read(join(project, 'atlas.skills.json'))).skills['notes-check']
      .request,
  ).toBe('team/notes@1.0.0')
  expect(
    JSON.parse(read(join(project, 'atlas.skills.lock.json'))).skills[
      'notes-check'
    ],
  ).toEqual(
    expect.objectContaining({
      source: 'catalog:../cat:notes/skills/notes-check',
      revision: '1.0.0',
    }),
  )
  rmSync(join(project, '.atlas/skill-cache'), { recursive: true, force: true })
  const synced = run('sync')
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
})

test.skipIf(!existsSync('/private/tmp'))(
  'a direct descriptor through /tmp and then /private/tmp is two sources, as main does',
  () => {
    const project = directory('atlas-project-')
    const spelled = mkdtempSync('/tmp/atlas-direct-')
    try {
      for (const [version, text] of [
        ['1.0.0', '# Notes one\n'],
        ['2.0.0', '# Notes two\n'],
      ] as const) {
        put(
          join(spelled, `notes/${version}.json`),
          JSON.stringify({
            schema: 1,
            name: 'notes',
            version,
            resources: [{ kind: 'instructions', path: `${version}.md` }],
          }),
        )
        put(join(spelled, `notes/${version}.md`), text)
      }
      const run = runner(project)
      expect(run('init').code).toBe(0)
      expect(run('add', join(spelled, 'notes/1.0.0.json')).code).toBe(0)
      expect(
        run('add', join('/private', spelled, 'notes/2.0.0.json')).code,
      ).toBe(0)
      // main related each spelling to the project as written, so the two strings differ.
      const routes = [
        relative(project, spelled),
        relative(project, join('/private', spelled)),
      ].map((route) => route.split('\\').join('/'))
      const manifest = JSON.parse(read(join(project, 'atlas.json')))
      expect(Object.values(manifest.sources).sort()).toEqual([...routes].sort())
      expect(Object.keys(manifest.packs)).toEqual(
        expect.arrayContaining(routes.map((route) => `${alias(route)}/notes`)),
      )
    } finally {
      rmSync(spelled, { recursive: true, force: true })
    }
  },
)

test('a skill add during an upgrading write is refused by the manifest lock', async () => {
  const { base, real, link, state } = layout({ manifest: main.guidance })
  const scope = ['--scope', 'user', '--home', link]
  let concurrent: { code: number; stderr: string } | undefined
  const { createProject, updatePacks } = await import('../src/project/index.ts')
  await updatePacks(
    createProject(base, 'user', link, () => {
      concurrent ??= runner(base)(
        'skill',
        'add',
        'personal/notes@1.0.0',
        '--host',
        'codex',
        ...scope,
      )
    }),
  )
  expect(concurrent?.code).toBe(1)
  expect(concurrent?.stderr).toContain('Atlas has a write lock.')
  expect(JSON.parse(read(join(state, 'atlas.json'))).schema).toBe(2)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  expect(runner(base)('sync', ...scope).code).toBe(0)
  expect(existsSync(join(real, '.agents/skills/notes-check'))).toBe(false)
})

test('an upgrading update during a skill add is refused by the manifest lock', async () => {
  // No guidance pin uses the source, so the skill may read it from its folder.
  const { base, real, link, state } = layout({ manifest: main.neither })
  const scope = ['--scope', 'user', '--home', link]
  let concurrent: { code: number; stderr: string } | undefined
  const { installSkill } = await import('../src/skills/index.ts')
  // skill add reads the schema 1 source, then an update tries to upgrade it before the publish.
  await installSkill(
    base,
    'personal/notes@1.0.0',
    { scope: 'user', home: link, hosts: ['codex'] },
    () => {
      concurrent ??= runner(base)('update', ...scope)
    },
  )
  expect(concurrent?.code).toBe(1)
  expect(concurrent?.stderr).toContain('Atlas has a write lock.')
  expect(read(join(state, 'atlas.json'))).toBe(main.neither)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  expect(runner(base)('sync', ...scope).code).toBe(0)
  expect(read(join(real, '.agents/skills/notes-check/SKILL.md'))).toContain(
    'Notes fixture.',
  )
})

test('a broken host setting for a host the profile does not use changes nothing', () => {
  const home = directory('atlas-home-')
  mkdirSync(join(home, '.claude'))
  put(
    join(home, '.atlas/atlas.json'),
    '{"schema":1,"packs":{},"hosts":["claude"]}',
  )
  symlinkSync('missing', join(home, 'dangling'))
  const run = runner(directory('atlas-cwd-'), {
    CODEX_HOME: 'dangling',
    COPILOT_HOME: 'dangling',
  })
  // doctor first detects hosts without the profile's list, as main does, so it is not checked here.
  for (const args of [['update'], ['sync']]) {
    const result = run(...args, '--scope', 'user', '--home', home)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
  }
})

test('a --home that is a broken link gets the usual message', () => {
  const base = directory('atlas-broken-home-')
  const home = join(base, 'home')
  symlinkSync(join(base, 'missing'), home)
  const run = runner(base)
  for (const args of [['init'], ['sync']]) {
    const result = run(...args, '--scope', 'user', '--home', home)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Repair the linked destination')
  }
  const doctor = run('doctor', '--scope', 'user', '--home', home)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('FAIL')
  expect(doctor.stdout).toContain('Repair the linked destination')
})

test('the shared prefix stops at a drive root when two Windows paths share nothing', async () => {
  const { win32 } = await import('node:path')
  const { sharedPrefix } = await import('../src/files/index.ts')
  expect(sharedPrefix('C:\\Users\\me', 'D:\\catalog', win32)).toBeUndefined()
  expect(sharedPrefix('C:\\Users\\me', 'C:\\catalog', win32)).toBe('C:\\')
  expect(sharedPrefix('C:\\Users\\me', 'C:\\Users\\shared', win32)).toBe(
    'C:\\Users',
  )
})

test('source add stops on a source path that links to itself, as main does', () => {
  const home = directory('atlas-home-')
  const run = runner(home)
  expect(run('init', '--scope', 'user', '--home', home).code).toBe(0)
  const before = read(join(home, '.atlas/atlas.json'))
  symlinkSync('loop', join(home, 'loop'))
  const added = run(
    'source',
    'add',
    'loop',
    './loop',
    '--scope',
    'user',
    '--home',
    home,
  )
  expect(added.code).toBe(1)
  expect(added.stderr).toContain('ELOOP')
  expect(read(join(home, '.atlas/atlas.json'))).toBe(before)
})

test.skipIf(root)(
  "a state folder Atlas cannot read gets main's message",
  () => {
    const home = directory('atlas-home-')
    const run = runner(home)
    expect(run('init', '--scope', 'user', '--home', home).code).toBe(0)
    chmodSync(join(home, '.atlas'), 0)
    try {
      const synced = run('sync', '--scope', 'user', '--home', home)
      expect(synced.code).toBe(1)
      // main (27b74bd) prints this line for the same state.
      expect(synced.stderr).toBe(
        `atlas ${version}: EACCES: permission denied, lstat '${join(home, '.atlas/.gitignore')}'\n`,
      )
    } finally {
      chmodSync(join(home, '.atlas'), 0o755)
    }
  },
)

test('a direct add whose generated name another route now holds picks the next free name', () => {
  const { base, real, state, scope } = layout5(main5.direct)
  const run = runner(join(base, 'links/deeper/x'))
  // The upgrade keeps local-518e08c8dd1a but stores the route to its folder from the real home.
  expect(run('update', ...scope).code).toBe(0)
  // A descriptor whose route from the real home is the old text, so it hashes to that name.
  const other = join(base, 'real/x/direct/plans')
  put(
    join(other, '3.0.0.json'),
    '{"schema":1,"name":"plans","version":"3.0.0","resources":[{"kind":"instructions","path":"three.md"}]}',
  )
  put(join(other, 'three.md'), '# Plans three\n')
  const added = runner(join(base, 'real/x'))(
    'add',
    './direct/plans/3.0.0.json',
    ...scope,
  )
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  const next = `local-${hash('../x/direct\n1').slice(0, 12)}`
  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    'local-518e08c8dd1a': '../../links/deeper/x/direct',
    [next]: '../x/direct',
  })
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Plans three')
})

const reviewSkill =
  '---\nname: review-check\ndescription: Review fixture.\n---\n\nBody.\n'

test('skill add of a bundled pack ignores a source alias with the same name', () => {
  const { base, real, link, state } = layout({
    manifest: JSON.stringify({
      ...JSON.parse(main.guidance),
      sources: { react: '../x/catalog' },
      packs: {
        'react/habits': JSON.parse(main.guidance).packs['personal/habits'],
      },
    }),
  })
  const added = runner(base)(
    'skill',
    'add',
    'react@1.0.0',
    '--host',
    'codex',
    '--scope',
    'user',
    '--home',
    link,
  )
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(
    existsSync(join(real, '.agents/skills/remote-data-ownership/SKILL.md')),
  ).toBe(true)
  expect(JSON.parse(read(join(state, 'atlas.json'))).schema).toBe(1)
})

test('a local skill request on another Windows drive stays absolute', async () => {
  const { win32 } = await import('node:path')
  const { localRequest } = await import('../src/files/index.ts')
  expect(localRequest('D:\\skills\\review-check', win32)).toBe(
    'D:\\skills\\review-check',
  )
  expect(localRequest('work/review-check', win32)).toBe('./work/review-check')
  expect(localRequest('.', win32)).toBe('./')
})

test('hosts warns about an ignored host home that cannot be resolved, and skill add does not resolve unused ones', () => {
  const home = directory('atlas-home-')
  const outside = directory('atlas-outside-')
  const cwd = directory('atlas-cwd-')
  mkdirSync(join(home, '.codex'))
  put(join(cwd, 'review-check/SKILL.md'), reviewSkill)
  symlinkSync(join(outside, 'missing'), join(outside, 'dangling'))
  const hosts = runner(cwd, { CODEX_HOME: join(outside, 'dangling') })(
    'hosts',
    '--scope',
    'user',
    '--home',
    home,
    '--json',
  )
  expect(hosts.code).toBe(0)
  expect(hosts.stderr).toContain(
    `Ignored CODEX_HOME ${join(outside, 'dangling')} because it cannot be resolved and is outside the selected home.`,
  )
  expect(() => JSON.parse(hosts.stdout)).not.toThrow()
  // A profile for Claude only: skill add never looks at CODEX_HOME, even a looping one or one through a file.
  put(
    join(home, '.atlas/atlas.json'),
    '{"schema":2,"packs":{},"hosts":["claude"]}',
  )
  symlinkSync('loop', join(home, 'loop'))
  put(join(home, 'file'), 'not a folder\n')
  for (const value of [join(home, 'loop'), join(home, 'file/codex')]) {
    const added = runner(cwd, { CODEX_HOME: value })(
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--scope',
      'user',
      '--home',
      home,
    )
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  }
})

test('the duplicate source warning names each scope that holds the old selection', () => {
  const project = directory('atlas-project-')
  put(
    join(project, 'catalog/notes/1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'notes',
      version: '1.0.0',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    }),
  )
  put(join(project, 'catalog/notes/rules.md'), '# Notes\n')
  mkdirSync(join(project, 'feature'))
  const run = runner(project)
  expect(run('init').code).toBe(0)
  // An older generated name for the same route, selected in the feature scope.
  expect(
    run('add', './catalog/notes/1.0.0.json', '--path', 'feature').code,
  ).toBe(0)
  const manifest = JSON.parse(read(join(project, 'atlas.json')))
  const [current] = Object.keys(manifest.sources)
  const old = 'local-aaaaaaaaaaaa'
  const pin = manifest.scopes.feature.packs[`${current}/notes`]
  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { [old]: 'catalog' },
      packs: { ...manifest.packs, [`${old}/notes`]: pin },
      scopes: { feature: { packs: { [`${old}/notes`]: pin } } },
    }),
  )
  rmSync(join(project, 'atlas.lock.json'))
  mkdirSync(join(project, 'other'))
  const added = run('add', './catalog/notes/1.0.0.json', '--path', 'other')
  expect(added.stderr).toBe('')
  // One command for each scope that still selects the old source.
  expect(added.stdout).toContain(
    `Run atlas remove ${old}/notes and atlas remove ${old}/notes --path feature to keep only the new source.`,
  )
})

const markerOf = (real: string, name: string) =>
  join(real, `.agents/skills/${name}/.atlas-skill.json`)

test('a 0.1.0 source that guidance and skills read from different folders upgrades to a split source', () => {
  const { base, real, link, written, resolved, state } = layout({
    manifest: main.guidance,
    skills: true,
  })
  const run = runner(base)
  const scope = ['--scope', 'user', '--home', link]
  // Sync reads schema 1 as main did and records the lock, installs and markers.
  expect(run('sync', ...scope).code).toBe(0)
  const lock = read(join(state, 'atlas.lock.json'))
  expect(lock).toContain('"source": "path:../x/catalog"')
  const unchanged = [
    join(state, 'atlas.skills.json'),
    join(state, 'atlas.skills.lock.json'),
    markerOf(real, 'notes-check'),
  ]
  const before = unchanged.map(read)
  const update = run('update', ...scope)
  expect(update.stderr).toBe('')
  expect(update.code).toBe(0)
  expect(read(join(state, 'atlas.json'))).toBe(`{
  "schema": 2,
  "sources": {
    "personal": {
      "guidance": "../../links/deeper/x/catalog",
      "skills": "../x/catalog"
    }
  },
  "packs": ${habitsPin}
}
`)
  expect(read(join(state, 'atlas.lock.json'))).toBe(
    lock.replace(
      '"source": "path:../x/catalog"',
      '"source": "path:../../links/deeper/x/catalog"',
    ),
  )
  expect(unchanged.map(read)).toEqual(before)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Written habits')
  const doctor = run('doctor', ...scope, '--json')
  expect(doctor.code).toBe(0)
  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'info',
      message: `Source personal reads guidance packs from ${written} and skills from ${resolved}.`,
    }),
  )
  // A new guidance pack and a new skill each come from their own folder.
  put(join(written, 'extra/1.0.0.md'), '# Written extra\n')
  expect(run('add', 'personal/extra', ...scope).code).toBe(0)
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Written extra')
  put(
    join(resolved, 'more/1.0.0.json'),
    '{"schema":1,"name":"more","version":"1.0.0","resources":[{"kind":"skill","path":"skills/more-check"}]}',
  )
  put(
    join(resolved, 'more/skills/more-check/SKILL.md'),
    '---\nname: more-check\ndescription: More fixture.\n---\n\nBody.\n',
  )
  const added = run(
    'skill',
    'add',
    'personal/more@1.0.0',
    '--host',
    'codex',
    ...scope,
  )
  expect(added.stderr).toBe('')
  expect(read(join(real, '.agents/skills/more-check/SKILL.md'))).toContain(
    'More fixture.',
  )
  expect(
    JSON.parse(read(join(state, 'atlas.skills.lock.json'))).skills['more-check']
      .source,
  ).toBe('catalog:../x/catalog:more/skills/more-check')
})

test('two 0.1.0 sources with split readings both upgrade', () => {
  const { base, real, state, scope } = layout5(
    main5.twoManifest,
    main5.twoSkills,
    main5.twoLock,
  )
  const run = runner(base)
  expect(run('update', ...scope).code).toBe(0)
  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    personal: {
      guidance: '../../links/deeper/x/catalog',
      skills: '../x/catalog',
    },
    team: { guidance: '../../links/deeper/y/catalog', skills: '../y/catalog' },
  })
  expect(read(join(state, 'atlas.skills.json'))).toBe(main5.twoSkills)
  expect(read(join(state, 'atlas.skills.lock.json'))).toBe(main5.twoLock)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  expect(run('sync', ...scope).code).toBe(0)
  const agents = read(join(real, '.codex/AGENTS.md'))
  expect(agents).toContain('# Written habits')
  expect(agents).toContain('# Written rules')
  expect(existsSync(join(real, '.agents/skills/notes-check/SKILL.md'))).toBe(
    true,
  )
  expect(existsSync(join(real, '.agents/skills/tools-check/SKILL.md'))).toBe(
    true,
  )
  expect(run('doctor', ...scope).code).toBe(0)
})

test('source add on a split source that skills use moves only its guidance', () => {
  const { base, real, link, resolved, state } = layout({
    manifest: main.guidance,
    skills: true,
  })
  // A copy of the guidance catalog in another folder, so the pin still matches.
  put(join(base, 'links/deeper/x/other/habits/1.0.0.md'), '# Written habits\n')
  const run = runner(join(base, 'links/deeper/x'))
  const scope = ['--scope', 'user', '--home', link]
  expect(run('sync', ...scope).code).toBe(0)
  expect(run('update', ...scope).code).toBe(0)
  const added = run('source', 'add', 'personal', './other', ...scope)
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(added.stdout).toContain(
    `Guidance packs now read source personal from ${join(base, 'links/deeper/x/other')}. Skills keep reading ${resolved}, because skills still use it.`,
  )
  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    personal: {
      guidance: '../../links/deeper/x/other',
      skills: '../x/catalog',
    },
  })
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  rmSync(join(real, '.agents/skills/notes-check'), { recursive: true })
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  // The skill still reads its own folder, and its lock still matches.
  expect(read(join(real, '.agents/skills/notes-check/SKILL.md'))).toContain(
    'Notes fixture.',
  )
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Written habits')
})

test('source add replaces a split source that no skill uses with one folder', () => {
  const { base, real, link, written, state } = layout({
    manifest: main.guidance,
    skills: true,
  })
  const run = runner(join(base, 'links/deeper/x'))
  const scope = ['--scope', 'user', '--home', link]
  expect(run('update', ...scope).code).toBe(0)
  // The user deselects the skill by editing both skill files, as in 0.1.0.
  for (const file of ['atlas.skills.json', 'atlas.skills.lock.json'])
    writeFileSync(join(state, file), '{\n  "schema": 1,\n  "skills": {}\n}\n')
  const added = run('source', 'add', 'personal', './catalog', ...scope)
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(added.stdout).toContain(
    `Guidance packs and skills now both read source personal from ${written}.`,
  )
  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    personal: '../../links/deeper/x/catalog',
  })
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Written habits')
  // Any other existing source still cannot be added again.
  expect(
    run('source', 'add', 'personal', './catalog', ...scope).stderr,
  ).toContain('Source "personal" already exists in atlas.json.')
})

test('sync that stores absolute paths in a 0.1.0 profile also writes the split source', () => {
  const { base, link, state, resolved } = layout({
    manifest: '{}',
    skills: true,
  })
  writeFileSync(
    join(state, 'atlas.json'),
    JSON.stringify({
      ...JSON.parse(main.guidance),
      sources: { personal: '../x/catalog', mirror: resolved },
    }),
  )
  const synced = runner(base)('sync', '--scope', 'user', '--home', link)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  const manifest = JSON.parse(read(join(state, 'atlas.json')))
  expect(manifest.schema).toBe(2)
  expect(manifest.sources).toEqual({
    personal: {
      guidance: '../../links/deeper/x/catalog',
      skills: '../x/catalog',
    },
    mirror: '../x/catalog',
  })
})

test('routes that look like a scheme are stored so they parse', () => {
  // A plain source added from a folder named a:b.
  const home = directory('atlas-home-')
  put(join(home, 'a:b/habits/1.0.0.md'), '# Colon habits\n')
  const run = runner(home)
  const scope = ['--scope', 'user', '--home', home]
  expect(run('init', ...scope).code).toBe(0)
  expect(run('source', 'add', 'colon', './a:b', ...scope).code).toBe(0)
  expect(JSON.parse(read(join(home, '.atlas/atlas.json'))).sources).toEqual({
    colon: './a:b',
  })
  expect(run('add', 'colon/habits', ...scope).code).toBe(0)
  expect(run('sync', ...scope).code).toBe(0)
  expect(run('doctor', ...scope).code).toBe(0)

  // A split source whose guidance folder is a:b inside the real home.
  const base = directory('atlas-colon-split-')
  const real = join(base, 'real/h')
  mkdirSync(join(real, '.codex'), { recursive: true })
  symlinkSync(real, join(base, 'link'), 'dir')
  const link = join(base, 'link')
  put(join(real, 'a:b/habits/1.0.0.md'), '# Colon habits\n')
  put(
    join(base, 'real/real/h/a:b/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )
  put(
    join(base, 'real/real/h/a:b/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes fixture.\n---\n\nBody.\n',
  )
  // 0.1.0 read "../real/h/a:b" from the link for guidance and from the real home for skills.
  put(
    join(real, '.atlas/atlas.json'),
    JSON.stringify({
      schema: 1,
      sources: { personal: '../real/h/a:b' },
      packs: {
        'personal/habits': { version: '1.0.0', sha256: hash('# Colon habits') },
      },
    }),
  )
  const split = runner(base)
  const splitScope = ['--scope', 'user', '--home', link]
  expect(
    split(
      'skill',
      'add',
      'personal/notes@1.0.0',
      '--host',
      'codex',
      ...splitScope,
    ).code,
  ).toBe(0)
  expect(split('update', ...splitScope).code).toBe(0)
  expect(JSON.parse(read(join(real, '.atlas/atlas.json'))).sources).toEqual({
    personal: { guidance: './a:b', skills: '../real/h/a:b' },
  })
  rmSync(join(real, '.atlas/skill-cache'), { recursive: true, force: true })
  const synced = split('sync', ...splitScope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Colon habits')
  expect(split('doctor', ...splitScope).code).toBe(0)
})

// main (27b74bd), from links/deeper/x with notes guidance there and a notes
// skill in real/x/catalog: atlas add ./catalog/notes/1.0.0.json;
// atlas skill add local-6a119262a070/notes@1.0.0 --host codex.
const directSplit = {
  manifest: `{
  "schema": 1,
  "packs": {
    "local-6a119262a070/notes": {
      "version": "1.0.0",
      "sha256": "5d0b4ee70dd2f32da5ff9ab786cc33759053518679b574907d59e973b242da6a"
    }
  },
  "sources": {
    "local-6a119262a070": "../x/catalog"
  }
}
`,
  skills: main.skills.replace(
    'personal/notes@1.0.0',
    'local-6a119262a070/notes@1.0.0',
  ),
  lock: main.skillLock.replace(
    'f5361e3855036da0f23e8c0f4c89a0ae1f9dc12e51136e2243db445427aaf674',
    'cbfe4f42326715825998386fd89da2a89c10dd96d4b57d310747928e15ec5f00',
  ),
}

test("re-adding a descriptor from a split source's guidance folder warns in add and doctor", () => {
  const { base, link, written, state } = layout({
    manifest: directSplit.manifest,
  })
  put(
    join(written, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"instructions","path":"rules.md"}]}',
  )
  put(join(written, 'notes/rules.md'), '# Written notes\n')
  put(join(state, 'atlas.skills.json'), directSplit.skills)
  put(join(state, 'atlas.skills.lock.json'), directSplit.lock)
  const run = runner(join(base, 'links/deeper/x'))
  const scope = ['--scope', 'user', '--home', link]
  expect(run('update', ...scope).code).toBe(0)
  expect(
    JSON.parse(read(join(state, 'atlas.json'))).sources['local-6a119262a070'],
  ).toEqual({
    guidance: '../../links/deeper/x/catalog',
    skills: '../x/catalog',
  })
  const added = run('add', './catalog/notes/1.0.0.json', ...scope)
  expect(added.stderr).toBe('')
  expect(added.stdout).toContain(
    'Pack notes is now selected from both local-6a119262a070 and',
  )
  const doctor = run('doctor', ...scope, '--json')
  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      message: expect.stringContaining('Pack notes is selected from both'),
    }),
  )
})
