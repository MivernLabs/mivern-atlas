import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const [command, action, flag, scope, ...tail] = Bun.argv.slice(2)
const calls = process.env.ATLAS_TEST_MCP_CALLS

assert(calls)
appendFileSync(calls, JSON.stringify(Bun.argv.slice(2)) + '\n')
assert.equal(command, 'mcp')
assert(action === 'add' || action === 'remove', `Unexpected action ${action}`)
assert.equal(flag, '-s')
assert(scope === 'project' || scope === 'user', `Unexpected scope ${scope}`)
assert.equal(homedir(), process.env.HOME)
assert(process.env.ATLAS_TEST_MCP_ROOT)
assert(resolve(homedir()).startsWith(resolve(process.env.ATLAS_TEST_MCP_ROOT)))

const stop = process.env.ATLAS_TEST_MCP_STOP

if (stop === action) {
  process.stderr.write('discard this line\nsecond line\nthird line\nhost rejected \u009b\u202e the write\n')
  process.exit(9)
}

if (process.env.ATLAS_TEST_MCP_HANG === action) {
  process.stderr.write('Waiting for the host to respond.\n')
  await Bun.sleep(30_000)
}

const boundary = tail.indexOf('--')
assert(boundary >= 0)

const [name, executable, ...args] = tail.slice(boundary + 1)
assert(name)

const file = scope === 'project'
  ? resolve('.mcp.json')
  : resolve(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json')

const config = existsSync(file)
  ? JSON.parse(readFileSync(file, 'utf8'))
  : { mcpServers: {} }

const servers = config.mcpServers ??= {}

if (action === 'add') {
  assert(executable)
  assert(!Object.hasOwn(servers, name), `Duplicate server ${name}`)

  const env: [string, string][] = []

  for (let i = 0; i < boundary; i += 2) {
    assert.equal(tail[i], '-e')
    const pair = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(tail[i + 1] ?? '')
    assert(pair?.[1])
    assert.equal(pair[2], '${' + pair[1] + '}')
    env.push([pair[1], pair[2]])
  }

  config.mcpServers = {
    ...servers,
    [name]: { type: 'stdio', command: executable, args, env: Object.fromEntries(env) },
  }
} else {
  assert.equal(boundary, 0)
  assert.equal(executable, undefined)
  assert(Object.hasOwn(servers, name))
  delete servers[name]
}

writeFileSync(file, JSON.stringify(config, null, 2) + '\n')
