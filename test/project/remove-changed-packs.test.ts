import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, run, success } = skillsSupport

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
  (_, selections) => {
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

    for (const { add } of [first!, ...remaining]) success(cwd, ...add)

    success(cwd, 'sync')
    success(cwd, 'doctor', '--json')

    for (const [name, folder] of selections) {
      const rendered = read(folder ? `${folder}/AGENTS.md` : 'AGENTS.md')
      expect(rendered).toContain(packs.get(name)!.text.trim())
      expect(rendered).not.toContain('�')
    }
  },
)
