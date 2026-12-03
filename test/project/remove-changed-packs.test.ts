import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, shellArgument, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, run, success } = skillsSupport

function advice(stderr: string) {
  return Array.from(
    stderr.matchAll(
      /run atlas (remove [^,]+), then atlas (add [^.]+@1\.0\.0[^.]*?)\. Removing/g,
    ),
    ([, remove, add]) => ({
      remove: remove!.split(' '),
      add: add!.split(' '),
    }),
  )
}

function projectFiles(cwd: string) {
  return readdirSync(cwd, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => [path, readFileSync(path)])
}

test.each([
  ['two packs', [['review'], ['style']]],
  [
    'one pack in two scopes',
    [
      ['review', 'web'],
      ['review', 'api'],
    ],
  ],
  ['three packs', [['review'], ['style'], ['tests']]],
] as const)(
  'recovers changed pins for %s using the printed commands',
  (scenario, selections) => {
    const cwd = fixture()
    success(cwd, 'init')
    success(cwd, 'source', 'add', 'team', './catalog')

    const packs = new Map<string, { path: string; text: string }>()

    for (const selection of selections) {
      const [name, folder] = selection
      const directory = join(cwd, 'catalog', name)
      const path = join(directory, '1.0.0.md')
      const text = `# Café ${name}\n\nRéviser les changements.\n`

      if (!packs.has(name)) {
        mkdirSync(directory, { recursive: true })

        // Match the pin Atlas 0.3.0 recorded when it decoded Latin-1 as UTF-8.
        writeFileSync(path, Buffer.from(text, 'latin1').toString('utf8'))
        packs.set(name, { path, text })
      }

      if (folder !== undefined) mkdirSync(join(cwd, folder))

      success(cwd, 'add', `team/${name}`, ...(folder ? ['--path', folder] : []))
    }

    const read = (path: string) => readFileSync(join(cwd, path), 'utf8')

    const guidance = selections.map(([, folder]) =>
      folder ? `${folder}/AGENTS.md` : 'AGENTS.md',
    )

    const before = guidance.map(read)
    const stateFiles = ['atlas.json', 'atlas.lock.json']
    const state = stateFiles.map((file) => JSON.parse(read(file)))

    for (const { path, text } of packs.values()) writeFileSync(path, text)

    const initial = run(cwd, 'sync')
    expect(initial.code).toBe(1)

    const [first] = advice(initial.stderr)
    expect(first).toBeDefined()

    const removed = run(cwd, ...first!.remove)
    expect(removed.code).toBe(1)
    expect(removed.stdout).toContain('Removed team/review')

    expect(removed.stderr).toContain(
      'Run every listed remove command before running the add commands',
    )

    expect(guidance.map(read)).toEqual(before)

    const firstAdd =
      /To select team\/review again, run atlas (add .+) after the removes\./
        .exec(removed.stderr)?.[1]
        ?.split(' ')

    expect(firstAdd).toEqual(first!.add)

    if (scenario === 'three packs') {
      const saved = projectFiles(cwd)
      const early = run(cwd, ...firstAdd!)
      expect(early.code).toBe(1)
      expect(early.stderr).toContain('Local pack team/style@1.0.0 changed.')
      expect(projectFiles(cwd)).toEqual(saved)
    }

    const [, firstName, , firstFolder] = first!.remove

    for (const [index, file] of stateFiles.entries()) {
      const expected = state[index]
      const group = firstFolder ? expected.scopes[firstFolder] : expected
      delete group.packs[firstName!]
      expect(JSON.parse(read(file))).toEqual(expected)
    }

    const remaining = advice(removed.stderr)
    expect(remaining).toHaveLength(selections.length - 1)

    const sync = run(cwd, 'sync')
    const doctor = run(cwd, 'doctor', '--json')
    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(1)

    for (const { add } of remaining) {
      expect(removed.stderr).toContain(`Local pack ${add[1]} changed.`)
    }

    const next = `run atlas ${remaining[0]!.remove.join(' ')}`
    expect(sync.stderr).toContain(next)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({
        level: 'fail',
        message: expect.stringContaining(next),
      }),
    )

    for (const [index, { remove }] of remaining.entries()) {
      const result = run(cwd, ...remove)
      expect(result.code).toBe(index === remaining.length - 1 ? 0 : 1)
    }

    success(cwd, ...firstAdd!)

    for (const { add } of remaining) success(cwd, ...add)

    success(cwd, 'sync')
    success(cwd, 'doctor', '--json')

    for (const [name, folder] of selections) {
      const rendered = read(folder ? `${folder}/AGENTS.md` : 'AGENTS.md')
      expect(rendered).toContain(packs.get(name)!.text.trim())
      expect(rendered).not.toContain('�')
    }
  },
)

test('prints the add and sync steps with the quoted personal home', () => {
  const cwd = fixture()
  const home = join(homeFixture(), 'review profile')
  const flags = ['--scope', 'user', '--home', home]
  const printedFlags = `--scope user --home ${shellArgument(home)}`

  mkdirSync(join(home, '.codex'), { recursive: true })
  success(cwd, 'init', ...flags)
  const catalog = join(home, '.atlas/catalog')
  success(cwd, 'source', 'add', 'team', catalog, ...flags)

  for (const name of ['review', 'style']) {
    const directory = join(catalog, name)
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, '1.0.0.md'), `# Old ${name}\n`)
    success(cwd, 'add', `team/${name}`, ...flags)
  }

  for (const name of ['review', 'style']) {
    writeFileSync(join(catalog, name, '1.0.0.md'), `# Café ${name}\n`)
  }

  const removed = run(cwd, 'remove', 'team/review', ...flags)
  expect(removed.code).toBe(1)
  expect(removed.stderr).toContain(`Then run atlas sync ${printedFlags}.`)

  expect(removed.stderr).toContain(
    `To select team/review again, run atlas add team/review@1.0.0 ${printedFlags} after the removes.`,
  )

  expect(removed.stderr).toContain(
    `run atlas remove team/style ${printedFlags}, then atlas add team/style@1.0.0 ${printedFlags}.`,
  )

  success(cwd, 'remove', 'team/style', ...flags)
  success(cwd, 'add', 'team/review@1.0.0', ...flags)
  success(cwd, 'add', 'team/style@1.0.0', ...flags)
  success(cwd, 'sync', ...flags)
  success(cwd, 'doctor', '--json', ...flags)

  const rendered = readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')
  expect(rendered).toContain('Café review')
  expect(rendered).toContain('Café style')
})
