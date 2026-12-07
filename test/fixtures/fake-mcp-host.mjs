import assert from 'node:assert/strict'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from 'node:path'
import { setTimeout } from 'node:timers/promises'

const argv = process.argv.slice(2)
const [command, action, ...tail] = argv
const { env } = process
const host = env.ATLAS_TEST_MCP_HOST ?? basename(process.execPath, '.exe')
const calls = env.ATLAS_TEST_MCP_CALLS

assert(calls)
appendFileSync(calls, JSON.stringify(argv) + '\n')
assert.equal(command, 'mcp')
assert(action === 'add' || action === 'remove', `Unexpected action ${action}`)
assert.equal(homedir(), env.HOME)
assert(env.ATLAS_TEST_MCP_ROOT)
assertWithinFixture(homedir())
assertWithinFixture(process.cwd())

if (env.ATLAS_TEST_MCP_STOP === action) {
  process.stderr.write(
    'discard this line\nsecond line\nthird line\nhost rejected \u009b\u202e the write\n',
  )

  process.exit(9)
}

if (env.ATLAS_TEST_MCP_NO_WRITE === action) process.exit(0)

if (env.ATLAS_TEST_MCP_HANG === action) {
  process.stderr.write('Waiting for the host to respond.\n')
  await setTimeout(30_000)
}

const { file, name, entry } = invocation()
assert(name)
assertWithinFixture(file)
const exists = existsSync(file)
const toml = host === 'codex'
const contents = exists ? readFileSync(file, 'utf8') : ''

const doc = toml
  ? contents
    ? Bun.TOML.parse(contents)
    : {}
  : contents
    ? JSON.parse(contents)
    : {}

const key = toml ? 'mcp_servers' : 'mcpServers'
const servers = (doc[key] ??= {})

if (host === 'gemini') {
  for (const [server, config] of Object.entries(servers))
    servers[server] = expandGeminiReferences(config)
}

if (entry !== undefined) {
  if (env.ATLAS_TEST_MCP_BAD_READBACK === '1') entry.args = ['unexpected']

  if (host === 'claude' || host === 'copilot')
    assert(!Object.hasOwn(servers, name), `Duplicate server ${name}`)

  Object.defineProperty(servers, name, {
    value: entry,
    enumerable: true,
    writable: true,
    configurable: true,
  })
} else {
  assert(Object.hasOwn(servers, name))
  delete servers[name]
}

mkdirSync(dirname(file), { recursive: true })
const tomlPrefix = contents.split(/^\[mcp_servers(?:[.\]])/m)[0]

writeFileSync(
  file,
  toml
    ? tomlPrefix + serializeToml(servers)
    : JSON.stringify(doc, null, 2) + '\n',
)

if (env.ATLAS_TEST_MCP_AFTER_WRITE === 'fail') process.exit(9)

if (env.ATLAS_TEST_MCP_AFTER_WRITE === 'corrupt') {
  writeFileSync(file, '{ "mcpServers": ')
  process.exit(9)
}

if (env.ATLAS_TEST_MCP_AFTER_WRITE === 'interrupt') process.kill(process.ppid, 'SIGINT')

if (['hang', 'interrupt'].includes(env.ATLAS_TEST_MCP_AFTER_WRITE)) {
  process.stderr.write('The host wrote the config and is still running.\n')
  await setTimeout(30_000)
}

function assertWithinFixture(path) {
  const route = relative(env.ATLAS_TEST_MCP_ROOT, path)

  assert(
    !isAbsolute(route) && route !== '..' && !route.startsWith('..' + sep),
    path,
  )
}

function invocation() {
  if (host === 'claude' || host === 'gemini') {
    const [flag, scope] = tail
    assert.equal(flag, '-s')
    assert(scope === 'project' || scope === 'user', `Unexpected scope ${scope}`)
    const claude = host === 'claude'

    const file = claude
      ? scope === 'project'
        ? resolve('.mcp.json')
        : resolve(env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json')
      : resolve(
          scope === 'project' ? '.' : env.GEMINI_CLI_HOME || homedir(),
          '.gemini',
          'settings.json',
        )

    if (
      !claude &&
      scope === 'project' &&
      env.ATLAS_TEST_MCP_UNTRUSTED === '1'
    ) {
      process.stderr.write(
        'Error: Cannot modify settings in an untrusted workspace. To enable this, verify the source of the repository and set GEMINI_CLI_TRUST_WORKSPACE=true or move your configuration to the global settings file.\n',
      )

      process.exit(1)
    }

    if (
      !claude &&
      scope === 'project' &&
      env.ATLAS_TEST_MCP_GEMINI_HOME === '1'
    ) {
      process.stderr.write(
        'Error: Please use --scope user to edit settings in the home directory.\n',
      )

      process.exit(1)
    }

    const rest = tail.slice(2)

    if (action === 'remove') {
      if (claude) assert.equal(rest.shift(), '--')

      assert.equal(rest.length, 1)

      return { file, name: rest[0] }
    }

    const references = parseReferences(rest, '-e')

    if (claude) assert.equal(rest.shift(), '--')

    const [name, command, ...args] = rest
    assert(command)

    if (!claude) {
      assert.equal(args.shift(), '--')
      assert.equal(Object.keys(references).length, 0)
      assert(!['__proto__', 'constructor', 'prototype'].includes(name))
    }

    const geminiArgs =
      env.ATLAS_TEST_MCP_GEMINI_NUMERIC === '1'
        ? args.map((arg) => (arg === '8080' ? 8080 : arg))
        : args

    const entry = claude
      ? { type: 'stdio', command, args, env: references }
      : {
          command,
          args: geminiArgs,
        }

    return { file, name, entry }
  }

  assert(host === 'codex' || host === 'copilot', `Unexpected host ${host}`)
  const toml = host === 'codex'

  const file = toml
    ? resolve(env.CODEX_HOME || resolve(homedir(), '.codex'), 'config.toml')
    : resolve(
        env.COPILOT_HOME || resolve(homedir(), '.copilot'),
        'mcp-config.json',
      )

  if (action === 'remove') {
    assert.equal(tail.length, 1)

    return { file, name: tail[0] }
  }

  const rest = [...tail]
  const references = toml ? {} : parseReferences(rest, '--env')
  const [name, boundary, command, ...args] = rest
  assert.equal(boundary, '--')
  assert(command)

  const entry = toml
    ? { command, ...(args.length > 0 && { args }) }
    : {
        tools: ['*'],
        type: 'local',
        command,
        args,
        ...(Object.keys(references).length > 0 && { env: references }),
      }

  return { file, name, entry }
}

function parseReferences(args, flag) {
  const pairs = []

  while (args[0] === flag) {
    args.shift()
    const pair = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(args.shift() ?? '')
    assert(pair?.[1])
    assert.equal(pair[2], '${' + pair[1] + '}')
    pairs.push([pair[1], pair[2]])
  }

  return Object.fromEntries(pairs)
}

function serializeToml(servers) {
  return Object.entries(servers)
    .map(([name, entry]) => {
      const props = Object.entries(entry).map(
        ([key, value]) => `${key} = ${JSON.stringify(value)}\n`,
      )

      return `[mcp_servers.${JSON.stringify(name)}]\n` + props.join('')
    })
    .join('\n')
}

function expandGeminiReferences(value) {
  if (typeof value === 'string')
    return value.replace(
      /\$(?:(\w+)|\{([^}]+?)(?::-([^}]*))?\})/g,
      (placeholder, plain, braced, fallback) =>
        env[plain ?? braced] ?? fallback ?? placeholder,
    )

  if (Array.isArray(value)) return value.map(expandGeminiReferences)

  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        expandGeminiReferences(item),
      ]),
    )

  return value
}
