import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { parse } from 'yaml'
import { portablePath } from '../../src/files/index.ts'
import { mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']
const command = ['--', 'node', 'tools.js']

function addWith(...flags: string[]): string[] {
  return ['mcp', 'add', 'tools', '--host', 'goose', ...flags, ...command]
}

const add = addWith(...userScope)
const remove = ['mcp', 'remove', 'tools', ...userScope]

const config = `# Goose settings
GOOSE_PROVIDER: openai   # keep this
extensions:
  # team server
  other:
    enabled: true
    type: stdio
    name: other
    cmd: other
    args: [ a, 'b' ]
    envs: { A: '1' }
    timeout: 300
GOOSE_MODEL: gpt
`

const entry = `  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
`

const installed = config.replace('GOOSE_MODEL', entry + 'GOOSE_MODEL')

// Goose follows XDG_CONFIG_HOME on macOS and Linux.
function configFile(home: string, xdg: string): string {
  return process.platform === 'win32'
    ? join(
        home,
        'AppData',
        'Roaming',
        'Block',
        'goose',
        'config',
        'config.yaml',
      )
    : join(xdg, 'goose', 'config.yaml')
}

function userWorkspace() {
  const fixture = workspace()
  const xdg = join(fixture.root, 'xdg')
  const env = { XDG_CONFIG_HOME: xdg }
  const file = configFile(fixture.home, xdg)
  expect(fixture.run(['init', ...userScope]).code).toBe(0)

  const write = (text: string) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }

  const run = (args: string[], extra: Record<string, string> = {}) =>
    fixture.run(args, { ...env, ...extra })

  return { ...fixture, env, file, run, write }
}

test('Goose keeps comments and other extensions through add, replace and remove', () => {
  const { file, run, write, calls } = userWorkspace()
  write(config)

  const added = run(add)
  expect(added.err).toBe('')
  expect(added.code).toBe(0)
  expect(added.out).toContain('MCP tools (goose)')
  expect(added.out).toContain('Installed.')
  expect(read(file)).toBe(installed)

  expect(run(['sync', '--check', ...userScope]).code).toBe(0)

  const replaced = run([...add.slice(0, -1), 'next.js'])
  expect(replaced.code).toBe(0)
  expect(replaced.out).toContain('Updated.')
  expect(read(file)).toBe(installed.replace('- "tools.js"', '- "next.js"'))

  const removed = run(remove)
  expect(removed.code).toBe(0)
  expect(read(file)).toBe(config)
  expect(calls()).toEqual([])
})

test('Goose writes environment names as env_keys and never their values', () => {
  const { file, run, write } = userWorkspace()
  write(config)

  const added = run(addWith(...userScope, '--env', 'TOOLS_TOKEN'))
  expect(added.err).toBe('')
  expect(added.code).toBe(0)

  expect(parse(read(file)).extensions.tools).toEqual({
    enabled: true,
    type: 'stdio',
    cmd: 'node',
    args: ['tools.js'],
    env_keys: ['TOOLS_TOKEN'],
  })

  expect(read(file)).not.toContain('test-secret-value')
  expect(run(['sync', '--check', ...userScope]).code).toBe(0)
  expect(run(remove).code).toBe(0)
  expect(read(file)).toBe(config)
})

test('Goose refuses lower-case environment names without writing', () => {
  const { run, write, snapshot } = userWorkspace()
  write(config)
  const before = snapshot()

  const refused = run(addWith(...userScope, '--env', 'tools_token'))
  expect(refused.code).toBe(1)

  expect(refused.err).toContain(
    'Goose reads environment variables by their upper-case names.',
  )

  expect(snapshot()).toEqual(before)
})

test('Goose leaves an unrecorded match and an edited entry alone', () => {
  const { file, run, write } = userWorkspace()

  const unowned = config.replace('  # team server', entry + '  # team server')
  write(unowned)
  const matching = run(add)
  expect(matching.code).toBe(0)
  expect(matching.out).toContain('no local ownership record')
  expect(read(file)).toBe(unowned)

  const different = unowned.replace('- "tools.js"', '- manual.js')
  write(different)
  const conflict = run(add)
  expect(conflict.code).toBe(1)
  expect(conflict.err).toContain('Conflict.')
  expect(read(file)).toBe(different)

  write(config)
  expect(run(add).code).toBe(0)
  const edited = read(file).replace('- "tools.js"', '- edited.js')
  write(edited)

  const drift = run(['sync', '--check', ...userScope])
  expect(drift.code).toBe(1)
  expect(drift.err).toContain('Edited entry.')
  expect(run(remove).out).toContain('Left the edited entry in place')
  expect(read(file)).toBe(edited)
})

test('Goose refuses malformed YAML and repeated keys and leaves the bytes unchanged', () => {
  const { file, run, write } = userWorkspace()

  const malformed = 'extensions: [unclosed\n'
  write(malformed)
  const invalid = run(add)
  expect(invalid.code).toBe(1)
  expect(invalid.err).toContain('Save it as valid YAML')
  expect(read(file)).toBe(malformed)

  const repeated = 'extensions:\n  tools: {}\n  tools: {}\n'
  write(repeated)
  const duplicate = run(add)
  expect(duplicate.code).toBe(1)
  expect(duplicate.err).toContain('without repeated keys')
  expect(read(file)).toBe(repeated)

  const flow = 'extensions: { other: { enabled: false } }\n'
  write(flow)
  const inline = run(add)
  expect(inline.code).toBe(1)
  expect(inline.err).toContain('Atlas cannot edit the YAML file in place.')
  expect(read(file)).toBe(flow)
})

test('Goose is unsupported in project scope', () => {
  const { run, snapshot } = workspace()
  const before = snapshot()

  const explicit = run(['mcp', 'add', 'tools', '--host', 'goose', ...command])
  expect(explicit.code).toBe(2)

  expect(explicit.err).toContain(
    'Goose reads extensions only from its user config.yaml.',
  )

  expect(snapshot()).toEqual(before)
})

test('Goose creates a missing user config and follows GOOSE_PATH_ROOT', () => {
  const { root, file, run } = userWorkspace()

  expect(run(add).code).toBe(0)

  expect(parse(read(file))).toEqual({
    extensions: {
      tools: { enabled: true, type: 'stdio', cmd: 'node', args: ['tools.js'] },
    },
  })

  const removed = run(remove)
  expect(removed.err).toBe('')
  expect(removed.code).toBe(0)

  const goose = join(root, 'goose-root')
  const moved = join(goose, 'config', 'config.yaml')
  const env = { GOOSE_PATH_ROOT: goose }
  const { run: runAt } = workspace()

  expect(runAt(['init', ...userScope], env).code).toBe(0)
  expect(runAt(add, env).code).toBe(0)
  expect(parse(read(moved)).extensions.tools.cmd).toBe('node')
})

test('Goose ignores XDG_CONFIG_HOME and GOOSE_PATH_ROOT under --home', () => {
  const { root, run } = workspace()
  const home = join(root, 'selected')
  mkdirSync(home)
  const flags = [...userScope, '--home', home]
  expect(run(['init', ...flags]).code).toBe(0)

  const outside = join(root, 'outside')
  const env = { XDG_CONFIG_HOME: outside, GOOSE_PATH_ROOT: outside }
  const added = run(addWith(...flags), env)
  expect(added.err).toBe('')
  expect(added.code).toBe(0)
  expect(existsSync(configFile(home, join(home, '.config')))).toBe(true)
  expect(existsSync(outside)).toBe(false)
})

test('Goose refuses unresolved and excessive aliases and leaves the bytes unchanged', () => {
  const { file, run, write } = userWorkspace()

  const laughs = [
    'a: &a [x, x, x, x, x, x, x, x, x, x]',
    'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]',
    'd: [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
    'extensions: {}',
    '',
  ].join('\n')

  for (const text of ['extensions:\n  other: *missing\n', laughs]) {
    write(text)
    const refused = run(add)
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('Save it as valid YAML')
    expect(refused.err).not.toContain('bug')
    expect(read(file)).toBe(text)
  }
})

test('Goose fills an extensions key with no value', () => {
  const { file, run, write } = userWorkspace()
  write('extensions:\nGOOSE_MODEL: gpt\n')

  const added = run(add)
  expect(added.err).toBe('')
  expect(added.code).toBe(0)
  expect(read(file)).toBe(`extensions:\n${entry}GOOSE_MODEL: gpt\n`)
  expect(run(['sync', '--check', ...userScope]).code).toBe(0)
})

test('Goose refuses upper-case server names and blocked environment names', () => {
  const { run, write, snapshot } = userWorkspace()
  write(config)
  const before = snapshot()

  const named = run([
    'mcp',
    'add',
    'MyTools',
    '--host',
    'goose',
    ...userScope,
    ...command,
  ])

  expect(named.code).toBe(1)

  expect(named.err).toContain(
    'Goose looks up extensions by their lower-case names.',
  )

  for (const name of ['TEMP', 'NODE_OPTIONS']) {
    const refused = run(addWith(...userScope, '--env', name))
    expect(refused.code).toBe(1)

    expect(refused.err).toContain(
      `Goose drops ${name} from an extension's environment.`,
    )
  }

  expect(snapshot()).toEqual(before)
})

test('Goose warns about other config sources without failing', () => {
  const { root, home, cwd, file, run, write } = userWorkspace()
  write(config)
  const outside = join(root, 'team.yaml')
  const team = 'extensions:\n  tools:\n    timeout: 60\n'
  writeFileSync(outside, team)
  writeFileSync(join(home, 'team.yaml'), team)
  writeFileSync(join(cwd, 'relative.yaml'), team)

  // Goose reads a relative path against its working folder, as Atlas does.
  const env = {
    GOOSE_ADDITIONAL_CONFIG_FILES: [
      outside,
      join(home, 'team.yaml'),
      'relative.yaml',
    ].join(delimiter),
  }

  const merged = (shown: string) =>
    `Goose merges extensions.tools from ${shown} into the entry Atlas manages.`

  const added = run(add, env)
  expect(added.code).toBe(0)
  expect(added.err).toContain(merged(portablePath(outside)))
  expect(added.err).toContain(merged('~/team.yaml'))
  expect(added.err).toContain(merged(portablePath(join(cwd, 'relative.yaml'))))
  expect(read(file)).toBe(installed)

  const listed = run(['mcp', 'list', ...userScope], env)
  expect(listed.code).toBe(0)
  expect(listed.err).toContain(`! Warning  goose: ${merged('~/team.yaml')}`)

  const rows = JSON.parse(run(['mcp', 'list', '--json', ...userScope], env).out)

  expect(rows).toContainEqual(
    expect.objectContaining({
      warnings: expect.arrayContaining([
        { host: 'goose', file: '~/team.yaml', message: merged('~/team.yaml') },
      ]),
    }),
  )

  const checked = run(['sync', '--check', ...userScope], env)
  expect(checked.code).toBe(0)
  expect(checked.err.split(merged('~/team.yaml'))).toHaveLength(2)

  const replaced = run(['sync', '--check', ...userScope], { EXTENSIONS: '{}' })
  expect(replaced.code).toBe(0)

  expect(replaced.err).toContain(
    'Goose reads extensions from the EXTENSIONS environment variable instead of',
  )

  expect(run(['sync', '--check', ...userScope]).err).not.toContain('Goose')
})

test('Goose warns about a plain on key in another source but not about 0b101', () => {
  const { root, run, write } = userWorkspace()
  write('extensions: {}\n')
  const extra = join(root, 'team.yaml')

  writeFileSync(
    extra,
    'extensions:\n  on:\n    timeout: 60\n  0b101:\n    timeout: 60\n',
  )

  const env = { GOOSE_ADDITIONAL_CONFIG_FILES: extra }

  for (const [name, warns] of [
    ['on', true],
    ['0b101', false],
  ] as const) {
    const result = run(
      ['mcp', 'add', name, '--host', 'goose', ...userScope, ...command],
      env,
    )

    expect(result.code).toBe(0)
    expect(result.err.includes(`extensions.${name} from`)).toBe(warns)
  }
})
