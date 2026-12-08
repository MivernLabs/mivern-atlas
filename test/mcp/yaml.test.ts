import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { entryHash } from '../../src/mcp-management/installs.ts'
import { writeYamlEntry } from '../../src/mcp-management/yaml/index.ts'
import { tools, yamlEntryWriter } from '../support/yaml-entry.ts'

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-yaml-')))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const signal = new AbortController().signal
const write = yamlEntryWriter()

const commented = `# Goose settings
GOOSE_PROVIDER: openai   # keep this
extensions:
  # team server
  other:
    enabled: true
    type: stdio
    name: other
    cmd: other
    args: [ a, 'b' ]
    timeout: 300
GOOSE_MODEL: gpt
`

test('adds after the last entry, keeps comments and formatting, and removes back to the same bytes', () => {
  const added = write(commented, tools)

  expect(added).toBe(`# Goose settings
GOOSE_PROVIDER: openai   # keep this
extensions:
  # team server
  other:
    enabled: true
    type: stdio
    name: other
    cmd: other
    args: [ a, 'b' ]
    timeout: 300
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
GOOSE_MODEL: gpt
`)

  expect(write(added, undefined, tools)).toBe(commented)
})

test('replaces only the owned entry', () => {
  const added = write(commented, tools)
  const next = { ...tools, args: ['next.js'], env_keys: ['TOOLS_TOKEN'] }

  expect(write(added, next, tools)).toBe(
    added.replace(
      '      - "tools.js"\n',
      '      - "next.js"\n    env_keys:\n      - "TOOLS_TOKEN"\n',
    ),
  )
})

test('keeps a comment that follows the owned entry', () => {
  const text = `extensions:
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
  # trailing note
  other:
    enabled: false
    type: stdio
    cmd: other
    args: []
`

  expect(write(text, undefined, tools)).toBe(`extensions:
  # trailing note
  other:
    enabled: false
    type: stdio
    cmd: other
    args: []
`)
})

test('leaves an empty mapping when it removes the last entry', () => {
  const text = `extensions: # managed below
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
GOOSE_MODEL: gpt
`

  expect(write(text, undefined, tools)).toBe(
    'extensions: {} # managed below\nGOOSE_MODEL: gpt\n',
  )
})

test('creates a missing file', () => {
  expect(write(undefined, tools)).toBe(`extensions:
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
`)
})

test('adds an extensions section when the file has none', () => {
  expect(write('# empty\nGOOSE_MODEL: gpt', tools)).toBe(`# empty
GOOSE_MODEL: gpt
extensions:
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
`)

  expect(write('', tools)).toBe(write(undefined, tools))
})

test('fills an empty extensions section', () => {
  const expected = `extensions:
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
GOOSE_MODEL: gpt
`

  expect(write('extensions:\nGOOSE_MODEL: gpt\n', tools)).toBe(expected)
  expect(write('extensions: {}\nGOOSE_MODEL: gpt\n', tools)).toBe(expected)

  expect(write('extensions:\n  {}\nGOOSE_MODEL: gpt\n', tools)).toBe(expected)
})

test('keeps CRLF line endings', () => {
  const text = 'extensions:\r\n  other:\r\n    enabled: true\r\n'

  expect(write(text, tools)).toBe(
    text +
      '  "tools":\r\n    enabled: true\r\n    type: "stdio"\r\n    cmd: "node"\r\n    args:\r\n      - "tools.js"\r\n',
  )
})

test('refuses an entry that differs from the expected state and leaves the bytes unchanged', () => {
  const added = write(commented, tools)
  const root = mkdtempSync(join(folder, 'case-'))
  const file = join(root, 'config.yaml')
  writeFileSync(file, added)

  const attempt = (installed: unknown) => () =>
    writeYamlEntry({
      root,
      user: false,
      file,
      change: { key: 'extensions', name: 'tools', value: undefined },
      installedSha256:
        installed === undefined ? undefined : entryHash(installed),
      signal,
    })

  expect(attempt({ ...tools, enabled: false })).toThrow(
    'The entry changed during sync.',
  )

  expect(readFileSync(file, 'utf8')).toBe(added)
})

test('refuses malformed YAML, repeated keys and flow mappings and leaves the bytes unchanged', () => {
  const cases: [string, string][] = [
    ['extensions: [unclosed\n', 'The entry changed during sync.'],
    [
      'extensions:\n  tools: {}\n  tools: {}\n',
      'The entry changed during sync.',
    ],
    ['extensions:\n  a: 1\nextensions: {}\n', 'The entry changed during sync.'],
    ['extensions: { other: 1 }\n', 'Atlas cannot edit the YAML file in place.'],
    ['- a list\n', 'The entry changed during sync.'],
  ]

  for (const [text, message] of cases) {
    const root = mkdtempSync(join(folder, 'case-'))
    const file = join(root, 'config.yaml')
    writeFileSync(file, text)

    expect(() =>
      writeYamlEntry({
        root,
        user: false,
        file,
        change: { key: 'extensions', name: 'tools', value: tools },
        installedSha256: undefined,
        signal,
      }),
    ).toThrow(message)

    expect(readFileSync(file, 'utf8')).toBe(text)
  }
})

test('quotes names and strings that plain YAML would read as numbers or booleans', () => {
  const tricky = { ...tools, args: ['0b101', 'on', '1e3', 'true'] }

  for (const name of ['0b101', 'true', 'on']) {
    const written = write(undefined, tricky, undefined, name)

    expect(written).toContain(`  "${name}":\n`)
    expect(written).toContain('      - "0b101"\n      - "on"\n')

    expect(parse(written, { version: '1.1' })).toEqual({
      extensions: { [name]: tricky },
    })
  }
})

test('keeps an argument that ends in two line breaks exact', () => {
  const multiline = { ...tools, args: ['first\n\n'] }
  const created = write(undefined, multiline)

  expect(parse(created).extensions.tools.args).toEqual(['first\n\n'])

  const added = write(commented, multiline)

  expect(parse(added).extensions.tools.args).toEqual(['first\n\n'])
  expect(write(added, undefined, multiline)).toBe(commented)
})

test('replaces changed fields only and keeps comments outside them', () => {
  const text = `extensions:
  tools:
    enabled: true
    # pinned build
    cmd: node
    type: stdio # local
    args:
      - tools.js
`

  const next = { ...tools, cmd: 'bun' }

  expect(write(text, next, tools)).toBe(
    text.replace('    cmd: node\n', '    cmd: "bun"\n'),
  )
})

test('refuses a replace that would drop a comment and leaves the bytes unchanged', () => {
  const cases = [
    `extensions:
  tools:
    enabled: true
    type: stdio
    cmd: node # pinned
    args:
      - tools.js
`,
    `extensions:
  tools:
    enabled: true
    type: stdio
    cmd: node
    args:
      # entry point
      - tools.js
`,
  ]

  for (const text of cases) {
    const root = mkdtempSync(join(folder, 'case-'))
    const file = join(root, 'config.yaml')
    writeFileSync(file, text)

    expect(() =>
      writeYamlEntry({
        root,
        user: false,
        file,
        change: {
          key: 'extensions',
          name: 'tools',
          value: { ...tools, cmd: 'bun', args: ['next.js'] },
        },
        installedSha256: entryHash(tools),
        signal,
      }),
    ).toThrow('has a comment that this update would remove')

    expect(readFileSync(file, 'utf8')).toBe(text)
  }
})

test('refuses unresolved and excessive aliases with the cannot-edit message', () => {
  const laughs = [
    'a: &a [x, x, x, x, x, x, x, x, x, x]',
    'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]',
    'd: [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
    'extensions: {}',
    '',
  ].join('\n')

  for (const text of ['extensions:\n  other: *missing\n', laughs]) {
    const root = mkdtempSync(join(folder, 'case-'))
    const file = join(root, 'config.yaml')
    writeFileSync(file, text)

    expect(() =>
      writeYamlEntry({
        root,
        user: false,
        file,
        change: { key: 'extensions', name: 'tools', value: tools },
        installedSha256: undefined,
        signal,
      }),
    ).toThrow('Atlas cannot edit the YAML file in place.')

    expect(readFileSync(file, 'utf8')).toBe(text)
  }
})

test('adds inside an empty document that ends with a marker', () => {
  expect(write('---\n...\n', tools)).toBe(
    `---\n${write(undefined, tools)}...\n`,
  )
})

test('removes the last entry from a file without a final line break', () => {
  const text = `GOOSE_MODEL: gpt
extensions:
  tools:
    enabled: true
    type: stdio
    cmd: node
    args:
      - tools.js`

  expect(write(text, undefined, tools)).toBe('GOOSE_MODEL: gpt\nextensions: {}')
})

test('adds after a comment indented under the last entry', () => {
  const text = `extensions:
  other:
    cmd: other
    # note about other
GOOSE_MODEL: gpt
`

  expect(write(text, tools)).toBe(
    text.replace(
      'GOOSE_MODEL',
      write(undefined, tools).slice(12) + 'GOOSE_MODEL',
    ),
  )
})

test('keeps a remote extension through add, replace and remove', () => {
  const remote = `extensions:
  remote:
    enabled: true
    type: streamable_http
    name: remote
    uri: https://mcp.example.com/mcp
    headers:
      X-Team: atlas
    timeout: 300
`

  const added = write(remote, tools)
  const next = { ...tools, args: ['next.js'] }
  const replaced = write(added, next, tools)

  expect(added.startsWith(remote)).toBe(true)
  expect(replaced.startsWith(remote)).toBe(true)
  expect(write(replaced, undefined, next)).toBe(remote)
})
