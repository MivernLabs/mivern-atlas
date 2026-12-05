import {
  existsSync,
  renameSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

function workspace() {
  const cwd = fixture()
  const home = fixture()

  return {
    cwd,
    home,
    put(file: string, text: string) {
      const path = join(cwd, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
    },
    read: (file: string) => readFileSync(join(cwd, file), 'utf8'),
    run(...args: string[]) {
      const { exitCode, stdout, stderr } = Bun.spawnSync(
        [process.execPath, cli, '--no-color', ...args],
        { cwd, env: githubFixtureEnvironment(home) },
      )

      return {
        code: exitCode,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
      }
    },
  }
}

const skill = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Fixture skill.\n---\n\n${body}\n`

test('lists sources and refuses to remove aliases selected in the root, a scope or a skill', () => {
  const { cwd, put, read, run } = workspace()
  mkdirSync(join(cwd, 'app'))

  put(
    'catalog/review/1.0.0.json',
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [
        { kind: 'instructions', path: 'rules.md' },
        { kind: 'skill', path: 'skills/review' },
      ],
    }),
  )

  put('catalog/review/rules.md', '# Review\n')

  put(
    'catalog/review/skills/review/SKILL.md',
    skill('review', 'Check the diff.'),
  )

  expect(run('init').code).toBe(0)
  expect(run('source', 'add', 'team', './catalog').code).toBe(0)
  expect(run('source', 'add', 'spare', './spare').code).toBe(0)
  expect(run('add', 'team/review').code).toBe(0)
  expect(run('add', 'team/review', '--path', 'app').code).toBe(0)
  expect(run('skill', 'add', 'team/review', '--host', 'codex').code).toBe(0)

  const manifest = read('atlas.json')
  const listed = run('source', 'list', '--json')
  expect(listed.code).toBe(0)
  expect(listed.stderr).toBe('')

  expect(JSON.parse(listed.stdout)).toEqual([
    { alias: 'spare', kind: 'local', path: './spare' },
    { alias: 'team', kind: 'local', path: './catalog' },
  ])

  const blocked = run('source', 'remove', 'team')
  expect(blocked.code).toBe(1)
  for (const command of [
    'atlas remove team/review\n',
    'atlas remove team/review --path app',
    'atlas skill remove review',
  ])
    expect(blocked.stderr).toContain(command)

  expect(run('source', 'update', 'team', '--ref', 'main').code).toBe(2)
  const local = run('source', 'update', 'team')
  expect(local.code).toBe(0)
  expect(local.stdout).toContain('reads a local catalog')
  expect(read('atlas.json')).toBe(manifest)

  const lock = read('atlas.lock.json')
  const guidance = read('AGENTS.md')
  expect(run('source', 'remove', 'spare').code).toBe(0)
  expect(JSON.parse(read('atlas.json')).sources).toEqual({ team: './catalog' })
  expect(read('atlas.lock.json')).toBe(lock)
  expect(read('AGENTS.md')).toBe(guidance)
  expect(read('.agents/skills/review/SKILL.md')).toContain('Check the diff.')
})

test('previews and refreshes a local selection, then refuses to replace an edited copy', () => {
  const { put, read, run } = workspace()
  const source = 'local/SKILL.md'
  const copy = '.agents/skills/notes/SKILL.md'
  expect(run('init').code).toBe(0)
  put(source, skill('notes', 'First.'))
  expect(run('skill', 'add', './local', '--host', 'codex').code).toBe(0)

  const listed = run('skill', 'list', '--json')
  expect(listed.code).toBe(0)
  expect(listed.stderr).toBe('')

  expect(JSON.parse(listed.stdout)).toEqual([
    { name: 'notes', source: 'path:local', revision: null, hosts: ['codex'] },
  ])

  const pin = read('atlas.skills.lock.json')
  put(source, skill('notes', 'Second.'))

  const preview = run('skill', 'update', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('Would refresh notes.')
  expect(read(copy)).toContain('First.')
  expect(read('atlas.skills.lock.json')).toBe(pin)

  expect(run('skill', 'update', 'notes', 'notes').code).toBe(0)
  expect(read(copy)).toContain('Second.')
  expect(run('skill', 'update').stdout).toContain('notes is current.')

  put(copy, skill('notes', 'My edit.'))
  put(source, skill('notes', 'Third.'))
  const blocked = run('skill', 'update')
  expect(blocked.code).toBe(1)
  expect(blocked.stderr).toContain('local edits')
  expect(read(copy)).toContain('My edit.')
  expect(run('skill', 'update', '--ref', 'main').code).toBe(2)
  expect(run('skill', 'update', 'missing').code).toBe(1)
})

test.each(['review', 'renamed'])(
  'advances a pack skill when a later version adds a second skill (folder: %s)',
  (folder) => {
    const { put, read, run } = workspace()

    const publish = (
      version: string,
      folderName: string,
      addSecond = false,
      declared = 'review',
    ) => {
      const path = `skills/${version}/${folderName}`
      const otherPath = `skills/${version}/other`

      put(
        `catalog/review/${version}.json`,
        JSON.stringify({
          schema: 1,
          name: 'review',
          version,
          resources: [
            { kind: 'instructions', path: 'rules.md' },
            { kind: 'skill', path },
            ...(addSecond ? [{ kind: 'skill', path: otherPath }] : []),
          ],
        }),
      )

      put(`catalog/review/${path}/SKILL.md`, skill(declared, version))

      if (addSecond)
        put(`catalog/review/${otherPath}/SKILL.md`, skill('other', version))
    }

    put('catalog/review/rules.md', '# Review\n')
    publish('1.0.0', 'review')
    publish('1.1.0', folder, true)
    expect(run('init').code).toBe(0)
    expect(run('source', 'add', 'team', './catalog').code).toBe(0)
    expect(run('add', 'team/review@1.0.0').code).toBe(0)
    expect(run('skill', 'add', 'team/review', '--host', 'codex').code).toBe(0)
    const manifest = read('atlas.json')

    const updated = run('skill', 'update', 'review')
    expect(updated.code).toBe(0)
    expect(read('.agents/skills/review/SKILL.md')).toContain('1.1.0')

    expect(JSON.parse(run('skill', 'list', '--json').stdout)[0].revision).toBe(
      '1.1.0',
    )

    expect(read('atlas.json')).toBe(manifest)

    expect(JSON.parse(read('atlas.skills.json')).skills.review.name).toBe(
      folder,
    )

    expect(run('sync', '--offline').code).toBe(0)

    expect(run('skill', 'update', 'review').stdout).toContain(
      'review is current.',
    )

    publish('1.2.0', 'different', true, 'different')
    const refused = run('skill', 'update', 'review')
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('No resource declares skill "review"')

    expect(refused.stderr).toContain(
      'atlas skill remove review, then atlas skill add team/review@1.2.0 --name <folder>',
    )

    expect(read('.agents/skills/review/SKILL.md')).toContain('1.1.0')
  },
)

test('lists and updates personal skills from an explicit home', () => {
  const { cwd, home, put, run } = workspace()
  const profile = ['--scope', 'user', '--home', home]
  put('local/SKILL.md', skill('notes', 'First.'))

  expect(
    run('skill', 'add', './local', '--host', 'codex', ...profile).code,
  ).toBe(0)

  const local = run('skill', 'list', '--json')
  expect(local.code).toBe(1)
  expect(local.stderr).toBe(run('source', 'list', '--json').stderr)

  expect(
    JSON.parse(run('skill', 'list', '--json', ...profile).stdout)[0].hosts,
  ).toEqual(['codex'])

  put('local/SKILL.md', skill('notes', 'Second.'))
  expect(run('skill', 'update', ...profile).code).toBe(0)

  expect(
    readFileSync(join(home, '.agents/skills/notes/SKILL.md'), 'utf8'),
  ).toContain('Second.')

  writeFileSync(
    join(home, '.agents/skills/notes/SKILL.md'),
    skill('notes', 'My edit.'),
  )

  const blocked = run('skill', 'add', './local', '--host', 'codex', ...profile)
  expect(blocked.code).toBe(1)

  expect(blocked.stderr).toContain(
    '"~/.agents/skills/notes" has local edits, so back it up before reinstalling.',
  )

  expect(existsSync(join(cwd, '.atlas'))).toBe(false)
  expect(readdirSync(home)).toContain('.atlas')
})

test('GitHub source update without a ref exits with 1', () => {
  const { put, run } = workspace()

  expect(run('init').code).toBe(0)

  put(
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      sources: { team: { repo: 'example/handbook', ref: 'a'.repeat(40) } },
    }),
  )

  const result = run('source', 'update', 'team')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('Pass --ref')
})

test('named direct GitHub update requires a ref, and an unnamed update skips it', () => {
  const { put, read, run } = workspace()

  put('local/SKILL.md', skill('notes', 'First.'))
  expect(run('skill', 'add', './local', '--host', 'codex').code).toBe(0)
  const manifest = JSON.parse(read('atlas.skills.json'))

  manifest.skills.direct = {
    request: 'https://github.com/example/handbook',
    ref: 'a'.repeat(40),
    path: 'skills/direct',
    hosts: ['codex'],
  }

  put('atlas.skills.json', JSON.stringify(manifest))

  const named = run('skill', 'update', 'direct')
  expect(named.code).toBe(1)

  expect(named.stderr).toContain(
    'direct. Pass --ref to refresh a direct GitHub skill.',
  )

  put('local/SKILL.md', skill('notes', 'Second.'))
  const all = run('skill', 'update')

  expect(all.code).toBe(0)

  expect(all.stdout).toContain(
    'Skipped direct. Pass --ref to refresh a direct GitHub skill.',
  )

  expect(all.stdout).toContain('update: .agents/skills/notes')
  expect(read('.agents/skills/notes/SKILL.md')).toContain('Second.')
})

test('a batch plans every skill before applying and reports each refusal', () => {
  const { put, read, run } = workspace()

  for (const name of ['clean', 'edited', 'refused']) {
    put(`${name}/SKILL.md`, skill(name, 'First.'))
    expect(run('skill', 'add', `./${name}`, '--host', 'codex').code).toBe(0)
    put(`${name}/SKILL.md`, skill(name, 'Second.'))
  }

  put('.agents/skills/edited/SKILL.md', skill('edited', 'My edit.'))
  put('.agents/skills/refused/SKILL.md', skill('refused', 'My edit.'))
  const lock = read('atlas.skills.lock.json')
  const routes = read('.atlas/skill-installs.json')

  for (const flags of [['--dry-run'], []]) {
    const result = run('skill', 'update', ...flags)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('No update attempted for clean.')

    for (const name of ['edited', 'refused']) {
      expect(result.stderr).toContain(
        `".agents/skills/${name}" has local edits, so back it up before reinstalling.`,
      )

      expect(result.stderr).not.toContain(`${name}. "`)
    }

    expect(read('.agents/skills/clean/SKILL.md')).toContain('First.')
    expect(read('atlas.skills.lock.json')).toBe(lock)
    expect(read('.atlas/skill-installs.json')).toBe(routes)
  }

  for (const name of ['edited', 'refused'])
    put(`.agents/skills/${name}/SKILL.md`, skill(name, 'First.'))

  expect(run('skill', 'update').code).toBe(0)
  expect(run('skill', 'update').stdout.match(/is current\./g)).toHaveLength(3)
})

test('removes an unused source from the chosen user profile', () => {
  const { home, run } = workspace()
  const flags = ['--scope', 'user', '--home', home]

  expect(run('init', ...flags).code).toBe(0)
  expect(run('source', 'add', 'team', './catalog', ...flags).code).toBe(0)
  expect(run('source', 'remove', 'team', ...flags).code).toBe(0)
  expect(run('source', 'list', '--json', ...flags).stdout.trim()).toBe('[]')

  expect(
    JSON.parse(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).sources,
  ).toBeUndefined()
})

test('repairs a stale selection digest and leaves an already current skill alone', () => {
  const { cwd, put, read, run } = workspace()

  put('local/SKILL.md', skill('notes', 'First.'))
  expect(run('skill', 'add', './local', '--host', 'codex').code).toBe(0)

  const original = read('atlas.skills.lock.json')
  const lock = JSON.parse(original)
  lock.skills.notes.selection = 'f'.repeat(64)
  put('atlas.skills.lock.json', JSON.stringify(lock))

  const repaired = run('skill', 'update', 'notes')
  expect(repaired.code).toBe(0)
  expect(repaired.stdout).toContain('Refreshed notes.')
  expect(read('atlas.skills.lock.json')).toBe(original)

  const bundle = join(cwd, '.atlas/skill-cache')
  renameSync(bundle, join(cwd, 'cache-aside'))

  const current = run('skill', 'update', 'notes')
  expect(current.code).toBe(0)
  expect(current.stdout).toContain('notes is current.')
  expect(existsSync(bundle)).toBe(false)
})

test('personal skill update names the original project manifest in an error', () => {
  const origin = workspace()
  const caller = workspace()
  const profile = ['--scope', 'user', '--home', origin.home]

  origin.put(
    'catalog/review/1.0.0.json',
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [{ kind: 'skill', path: 'skills/review' }],
    }),
  )

  origin.put('catalog/review/skills/review/SKILL.md', skill('review', 'First.'))
  expect(origin.run('init').code).toBe(0)
  expect(origin.run('source', 'add', 'team', './catalog').code).toBe(0)

  expect(
    origin.run(
      'skill',
      'add',
      'team/review@1.0.0',
      '--host',
      'codex',
      ...profile,
    ).code,
  ).toBe(0)

  origin.put('atlas.json', JSON.stringify({ schema: 2, packs: {} }))

  const update = caller.run('skill', 'update', 'review', ...profile)
  expect(update.code).toBe(1)

  expect(update.stderr).toContain(
    join(origin.cwd, 'atlas.json').replaceAll('\\', '/'),
  )
})
