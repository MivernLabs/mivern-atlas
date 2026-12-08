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
  sep,
} from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { parseInvocation } from './fake-mcp-invocation.mjs'

const argv = process.argv.slice(2)
const [command, action, ...tail] = argv
const { env } = process
const host = env.ATLAS_TEST_MCP_HOST ?? basename(process.execPath, '.exe')
const calls = env.ATLAS_TEST_MCP_CALLS

assert(calls)
appendFileSync(calls, JSON.stringify(argv) + '\n')
assert.equal(command, 'mcp')
assert(action === 'add' || action === 'add-json' || action === 'remove', `Unexpected action ${action}`)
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

const { file, name, entry } = parseInvocation({ host, action, tail, env })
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
    ? host === 'devin'
      ? Bun.JSONC.parse(contents)
      : JSON.parse(contents)
    : host === 'muse' ? { schema_version: 1 } : {}

const key = toml ? 'mcp_servers' : 'mcpServers'

if (host === 'muse' && Object.hasOwn(doc, 'mcp_servers')) {
  assert(!Object.hasOwn(doc, 'mcpServers'))
  doc.mcpServers = doc.mcp_servers
  delete doc.mcp_servers
}

const servers = (doc[key] ??= {})

if (host === 'gemini') {
  for (const [server, config] of Object.entries(servers))
    servers[server] = expandGeminiReferences(config)
}

if (entry !== undefined) {
  if (env.ATLAS_TEST_MCP_BAD_READBACK === '1') entry.args = ['unexpected']

  if (host === 'claude' || host === 'copilot' || host === 'muse')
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

if (env.ATLAS_TEST_MCP_AFTER_WRITE === 'missing') delete servers[name]

mkdirSync(dirname(file), { recursive: true })
const tomlPrefix = contents.split(/^\[mcp_servers(?:[.\]])/m)[0]

writeFileSync(
  file,
  toml
    ? tomlPrefix + serializeToml(servers)
    : JSON.stringify(doc, null, 2) + '\n',
)

if (['fail', 'missing'].includes(env.ATLAS_TEST_MCP_AFTER_WRITE)) process.exit(9)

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
