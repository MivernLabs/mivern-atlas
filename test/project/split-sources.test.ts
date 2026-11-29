import { join } from 'node:path'
import { rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, schemaSupport, shownPath } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { layout, main, put, runner, read, hash } = schemaSupport

afterEach(removeFixtures)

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
  expect(added.stderr).toContain('resolves outside ~/.atlas')
  expect(added.code).toBe(0)

  expect(added.stdout).toContain(
    `Guidance packs now read source personal from ${shownPath(join(base, 'links/deeper/x/other'))}. Skills keep reading ${shownPath(resolved)}, because skills still use it.`,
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
  expect(added.stderr).toContain('resolves outside ~/.atlas')
  expect(added.code).toBe(0)

  expect(added.stdout).toContain(
    `Guidance packs and skills now both read source personal from ${shownPath(written)}.`,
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

// Windows cannot create a folder whose name contains ":".
test.skipIf(process.platform === 'win32')(
  'routes that look like a scheme are stored so they parse',
  () => {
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
          'personal/habits': {
            version: '1.0.0',
            sha256: hash('# Colon habits'),
          },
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
  },
)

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

  expect(added.stderr).toContain(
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
