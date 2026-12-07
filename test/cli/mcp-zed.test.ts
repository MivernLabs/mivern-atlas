import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { parseJsonText } from '../../src/mcp-management/json-file.ts'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const command = ['--', 'node', 'tools.js']
const add = ['mcp', 'add', 'tools', '--host', 'zed', ...command]

function addWith(...flags: string[]): string[] {
  return ['mcp', 'add', 'tools', '--host', 'zed', ...flags, ...command]
}

const remove = ['mcp', 'remove', 'tools']

// Zed's native remote entry format is { url, headers }.
const settings = `// Zed project settings
{
  "tab_size": 2, // keep this
  "context_servers": {
    /* team server */
    "other": { "command": "other", "args": [], "env": { "A": "1" } },
    "remote": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer token" },
    },
  },
  "languages": {},
}
`

const installed = settings.replace(
  '  },\n  "languages"',
  `    "tools": {
      "command": "node",
      "args": [
        "tools.js"
      ]
    },
  },
  "languages"`,
)

function zedSettings(file: string): unknown {
  return parseJsonText(read(file), 'jsonc')
}

function projectSettings(cwd: string, text: string): string {
  const file = join(cwd, '.zed', 'settings.json')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)

  return file
}

test('Zed keeps comments, trailing commas and remote entries, and removes back to the original bytes when context_servers existed', () => {
  const { cwd, installs, run, calls } = workspace()
  const file = projectSettings(cwd, settings)

  const added = run(add)
  expect(added.err).toBe('')
  expect(added.code).toBe(0)
  expect(added.out).toContain('MCP tools (zed)  .zed/settings.json  Installed.')
  expect(read(file)).toBe(installed)

  expect(json(installs).installs).toEqual([
    expect.objectContaining({ host: 'zed', file, name: 'tools' }),
  ])

  expect(run(['sync', '--check']).code).toBe(0)

  const replaced = run([...add.slice(0, -1), 'next.js'])
  expect(replaced.code).toBe(0)
  expect(replaced.out).toContain('Updated.')
  expect(read(file)).toBe(installed.replace('"tools.js"', '"next.js"'))

  const removed = run(remove)
  expect(removed.code).toBe(0)
  expect(read(file)).toBe(settings)
  expect(json(installs).installs).toEqual([])
  expect(calls()).toEqual([])
})

test('Zed leaves an empty table or file behind when Atlas created them', () => {
  const { cwd, run } = workspace()
  const file = projectSettings(cwd, '{\n  "tab_size": 2,\n}\n')

  expect(run(add).code).toBe(0)
  expect(run(remove).code).toBe(0)
  expect(zedSettings(file)).toEqual({ tab_size: 2, context_servers: {} })

  const fresh = workspace()
  expect(fresh.run(add).code).toBe(0)
  expect(fresh.run(remove).code).toBe(0)

  expect(zedSettings(join(fresh.cwd, '.zed', 'settings.json'))).toEqual({
    context_servers: {},
  })
})

test('Zed replace edits only changed members and keeps comments and key order inside the entry', () => {
  const { cwd, run } = workspace()
  const file = projectSettings(cwd, '{}\n')
  expect(run(add).code).toBe(0)

  const commented = read(file).replace(
    '"command": "node",',
    '// launcher\n      "command": "node", // keep beside\n',
  )

  writeFileSync(file, commented)
  expect(run(['sync', '--check']).code).toBe(0)

  expect(run([...add.slice(0, -1), 'next.js']).code).toBe(0)
  expect(read(file)).toBe(commented.replace('"tools.js"', '"next.js"'))

  const inArgs = read(file).replace('"next.js"', '"next.js" /* pinned */')
  writeFileSync(file, inArgs)
  const refused = run([...add.slice(0, -1), 'later.js'])
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('has a comment that this update would remove')
  expect(read(file)).toBe(inArgs)
})

test('Zed refuses a repeated name or context_servers key before any edit and reports it during inspection', () => {
  const { cwd, run } = workspace()

  const repeatedName = `{
  "context_servers": {
    "tools": { "command": "node", "args": ["a.js"] },
    "tools": { "command": "node", "args": ["b.js"] },
  },
}
`

  const file = projectSettings(cwd, repeatedName)
  const refusedName = run(add)
  expect(refusedName.code).toBe(1)

  expect(refusedName.err).toContain(
    `Server "tools" appears more than once in context_servers in ${portablePath(file)}.`,
  )

  expect(read(file)).toBe(repeatedName)

  projectSettings(cwd, '{}\n')
  expect(run(add).code).toBe(0)

  const repeatedKey = read(file).replace('{\n', '{\n  "context_servers": {},\n')

  writeFileSync(file, repeatedKey)

  const message = `The root key "context_servers" appears more than once in ${portablePath(file)}.`

  for (const args of [
    [...add.slice(0, -1), 'next.js'],
    ['sync', '--check'],
    ['doctor'],
    remove,
  ]) {
    const result = run(args)
    expect(result.code).toBe(1)
    expect(result.out + result.err).toContain(message)
  }

  expect(read(file)).toBe(repeatedKey)
})

test('Zed remove takes a same-line comment with the entry and keeps a comment before the previous comma', () => {
  const { cwd, run } = workspace()
  const file = projectSettings(cwd, '{}\n')
  expect(run(add).code).toBe(0)

  const entry = read(file).match(/ {4}"tools": \{[\s\S]*?\n {4}\}/)?.[0]

  if (entry === undefined) throw new Error('Expected the installed entry.')

  writeFileSync(
    file,
    `{
  "context_servers": {
    "alpha": { "command": "a", "args": [] } /* keep before comma */,
${entry} // drop with tools
  }
}
`,
  )

  expect(run(remove).code).toBe(0)

  expect(read(file)).toBe(`{
  "context_servers": {
    "alpha": { "command": "a", "args": [] } /* keep before comma */
  }
}
`)
})

test('Zed leaves an unrecorded match and an edited entry alone', () => {
  const { cwd, run } = workspace()

  const unowned = settings.replace(
    '"other": {',
    '"tools": { "command": "node", "args": ["tools.js"] },\n    "other": {',
  )

  const file = projectSettings(cwd, unowned)
  const matching = run(add)
  expect(matching.code).toBe(0)
  expect(matching.out).toContain('no local ownership record')
  expect(read(file)).toBe(unowned)

  const different = unowned.replace('"tools.js"', '"manual.js"')
  writeFileSync(file, different)
  const conflict = run(add)
  expect(conflict.code).toBe(1)
  expect(conflict.err).toContain('Conflict.')
  expect(read(file)).toBe(different)

  projectSettings(cwd, settings)
  expect(run(add).code).toBe(0)
  const edited = read(file).replace('"tools.js"', '"edited.js"')
  writeFileSync(file, edited)

  const drift = run(['sync', '--check'])
  expect(drift.code).toBe(1)
  expect(drift.err).toContain('Edited entry.')
  expect(run(remove).out).toContain('Left the edited entry in place')
  expect(read(file)).toBe(edited)
})

test('Zed refuses environment references and unreadable settings without writing', () => {
  const { cwd, run, snapshot } = workspace()
  const file = projectSettings(cwd, settings)
  const before = snapshot()

  const env = run(addWith('--env', 'TOOLS_TOKEN'))
  expect(env.code).toBe(1)
  expect(env.err).toContain('Unsupported host or scope.')

  expect(env.err).toContain(
    'Zed passes environment values to the server as written and does not expand references.',
  )

  expect(snapshot()).toEqual(before)

  writeFileSync(file, "{'context_servers': {}}")
  const invalid = run(add)
  expect(invalid.code).toBe(1)

  expect(invalid.err).toContain('Save it as valid JSONC and rerun Atlas.')
})

test('Zed remove and replace refuse an edit that lands after the plan check', () => {
  const { cwd, root, installs, run } = workspace()
  const file = projectSettings(cwd, settings)
  expect(run(add).code).toBe(0)

  const edited = read(file).replace('"tools.js"', '"manual.js"')
  const record = read(installs)

  // Read 1 is the plan inspection and read 2 is the check before the edit.
  // The edit reads a third time, after this overwrite.
  for (const [args, preloadName] of [
    [remove, 'edit-before-remove.ts'],
    [[...add.slice(0, -1), 'next.js'], 'edit-before-replace.ts'],
  ] as const) {
    writeFileSync(file, installed)
    const preload = join(root, preloadName)

    writeFileSync(
      preload,
      `
      import * as fs from 'node:fs'
      import { mock } from 'bun:test'
      const readFileSync = fs.readFileSync
      let reads = 0
      mock.module('node:fs', () => ({
        ...fs,
        readFileSync(path, options) {
          const result = readFileSync(path, options)
          if (path === ${JSON.stringify(file)} && ++reads === 2)
            fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(edited)})
          return result
        },
      }))
    `,
    )

    const result = run([...args], undefined, preload)
    expect(result.code).toBe(1)
    expect(result.err).toContain('The entry changed during sync.')
    expect(read(file)).toBe(edited)
    expect(read(installs)).toBe(record)
  }
})

// The shared JSON editor puts a new entry on its own line. In a one-line
// object with a trailing comma, the remove keeps the data and leaves that
// line break and indent before the closing brace.
test('Zed keeps the data of a one-line file with a trailing comma after add and remove', () => {
  const { cwd, run } = workspace()

  for (const [text, removed] of [
    [
      '{"context_servers": {"a": {"command": "x"},}}',
      '{"context_servers": {"a": {"command": "x"},\n  }}',
    ],
    [
      '{"context_servers": {"a": {"command": "x"},},}\n',
      '{"context_servers": {"a": {"command": "x"},\n  },}\n',
    ],
  ] as const) {
    const file = projectSettings(cwd, text)
    expect(run(add).code).toBe(0)

    expect(zedSettings(file)).toEqual({
      context_servers: {
        a: { command: 'x' },
        tools: { command: 'node', args: ['tools.js'] },
      },
    })

    expect(run(remove).code).toBe(0)
    expect(read(file)).toBe(removed)
    expect(zedSettings(file)).toEqual(parseJsonText(text, 'jsonc'))
  }
})
