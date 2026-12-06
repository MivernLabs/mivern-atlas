import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest } from '../../../src/lock/index.ts'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import { fixture, put, removeFixtures, success } from '../../support/scopes.ts'
import { rules, view } from './support.ts'

afterEach(removeFixtures)

test('counts the written UTF-8 and CRLF bytes in render order', () => {
  const cwd = fixture()

  const markdown = [
    '# Review',
    '',
    'Café',
    '',
    '## First',
    'Read the diff.',
    '',
    '```md',
    '## Example',
    '```',
    '',
    '## Second ##',
    'Check the tests.',
    '',
    '## First',
    'Résumé',
    '',
    '## Fourth',
    'Ship.',
  ].join('\n')

  put(cwd, 'packs/review/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './packs' },
      packs: {
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
        core: '1.1.0',
      },
    }),
  )

  put(cwd, '.atlas/rules/z.md', ' Last \r\n ')
  put(cwd, '.atlas/rules/a.md', '  # Québec\r\nRead this.\r\n')
  put(cwd, 'AGENTS.md', 'Manual prefix\r\n')
  success(cwd, 'sync', '--offline')

  const before = readFileSync(join(cwd, 'AGENTS.md'))
  const json = view(cwd)

  const section = before
    .toString()
    .match(/<!-- atlas:begin[\s\S]+<!-- atlas:end -->/)?.[0]

  expect(section).toBeDefined()
  expect(Object.keys(json)).toEqual(['schema', 'file', 'budgets', 'items'])

  expect(json.file).toEqual({
    path: 'AGENTS.md',
    bytes: before.length,
    managedBytes: Buffer.byteLength(section ?? ''),
    overheadBytes:
      json.file.managedBytes -
      json.items.reduce((sum, item) => sum + item.bytes, 0),
  })

  expect(json.items.map(({ name }) => name)).toEqual([
    '.atlas/rules/a.md',
    '.atlas/rules/z.md',
    'team/review',
    'core',
  ])

  expect(json.items[0]).toEqual({
    kind: 'rule',
    name: '.atlas/rules/a.md',
    version: null,
    bytes: Buffer.byteLength(
      '\r\n\r\n<!-- rules: .atlas/rules/a.md -->\r\n\r\n# Québec\r\nRead this.',
    ),
  })

  const pack = json.items[2]

  if (pack?.kind !== 'pack') throw new Error('Expected the sourced pack.')

  expect(pack).toEqual({
    kind: 'pack',
    name: 'team/review',
    version: '1.0.0',
    bytes: Buffer.byteLength(
      ('\n\n<!-- pack: team/review@1.0.0 -->\n\n' + markdown).replaceAll(
        '\n',
        '\r\n',
      ),
    ),
    overheadBytes: Buffer.byteLength(
      '\r\n\r\n<!-- pack: team/review@1.0.0 -->\r\n\r\n# Review\r\n\r\nCafé\r\n\r\n',
    ),
    sections: [
      {
        heading: 'First',
        occurrence: 1,
        bytes: Buffer.byteLength(
          '## First\r\nRead the diff.\r\n\r\n```md\r\n## Example\r\n```\r\n\r\n',
        ),
        enabled: true,
      },
      {
        heading: 'Second',
        bytes: Buffer.byteLength('## Second ##\r\nCheck the tests.\r\n\r\n'),
        enabled: true,
      },
      {
        heading: 'First',
        occurrence: 2,
        bytes: Buffer.byteLength('## First\r\nRésumé\r\n\r\n'),
        enabled: true,
      },
      {
        heading: 'Fourth',
        bytes: Buffer.byteLength('## Fourth\r\nShip.'),
        enabled: true,
      },
    ],
  })

  expect(
    pack.sections.reduce((sum, { bytes }) => sum + bytes, pack.overheadBytes),
  ).toBe(pack.bytes)

  const plain = rules(cwd, []).stdout

  expect(plain).toContain('... 1 more')

  const digitEnds = plain
    .split('\n')
    .slice(5)
    .flatMap((line) => {
      const ending = /\d(?: bytes)?$/.exec(line)

      return ending ? [Bun.stringWidth(line.slice(0, ending.index + 1))] : []
    })

  expect(digitEnds.length).toBeGreaterThan(4)
  expect(new Set(digitEnds).size).toBe(1)
  expect(readFileSync(join(cwd, 'AGENTS.md'))).toEqual(before)
})

test('warns on each host budget and preserves the plain layout in color', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(cwd, '.atlas/rules/big.md', 'é'.repeat(17_000))

  const plain = rules(cwd, ['--no-color'])
  const colored = rules(cwd, ['--color'])
  const { warn } = terminalSymbols()
  expect(plain.code).toBe(0)
  expect(colored.code).toBe(0)
  expect(plain.stdout).toContain('of 32,768 bytes (default)')
  expect(plain.stdout).toContain('of 24,000 bytes')
  expect(plain.stderr).toContain(`${warn} Codex truncates guidance`)
  expect(plain.stderr).toContain(`${warn} Antigravity truncates AGENTS.md`)
  expect(colored.stdout).toContain('\x1b[')
  expect(colored.stderr).toContain('\x1b[33m')
  expect(Bun.stripANSI(colored.stdout)).toBe(plain.stdout)
  expect(Bun.stripANSI(colored.stderr)).toBe(plain.stderr)

  expect(view(cwd).budgets.map(({ bytes, limit }) => bytes > limit)).toEqual([
    true,
    true,
  ])
})

test('reports the projected size when the existing managed section is stale', () => {
  const cwd = fixture()
  success(cwd, 'init')
  const path = join(cwd, 'AGENTS.md')
  const before = readFileSync(path)

  put(cwd, '.atlas/rules/project.md', '# New guidance\n' + 'é'.repeat(17_000))
  const projected = view(cwd)

  expect(projected.file.bytes).toBeGreaterThan(before.length)

  expect(projected.budgets.map(({ bytes }) => bytes)).toEqual([
    projected.file.bytes,
    projected.file.bytes,
  ])

  expect(readFileSync(path)).toEqual(before)

  success(cwd, 'sync', '--offline')
  expect(projected.file.bytes).toBe(readFileSync(path).length)
})
