import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

export function parseInvocation({ host, action, tail, env }) {
  if (host === 'devin') return devinInvocation({ action, tail, env })

  if (host === 'muse' || host === 'cline') {
    const [name, flag, ...rest] = tail
    const muse = host === 'muse'

    const file = muse
      ? resolve(env.XDG_CONFIG_HOME, 'muse', 'settings.json')
      : env.CLINE_MCP_SETTINGS_PATH

    if (action === 'remove') {
      if (muse) assert.equal(flag, '--user')
      else assert.equal(flag, undefined)

      return { file, name }
    }

    if (muse) {
      assert.equal(action, 'add-json')
      assert.equal(rest[0], '--user')

      return { file, name, entry: JSON.parse(flag) }
    }

    assert.equal(flag, '--yes')
    assert.equal(rest.shift(), '--')
    const [command, ...args] = rest
    assert(command)

    const stdio = { type: 'stdio', command, ...(args.length > 0 && { args }) }

    return { file, name, entry: { transport: stdio } }
  }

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

// Devin CLI 3000.15.14 writes stdio entries this way and omits empty args.
function devinInvocation({ action, tail, env }) {
  const [flag, scope, ...rest] = tail
  assert.equal(flag, '-s')
  assert(scope === 'project' || scope === 'user', `Unexpected scope ${scope}`)

  const config =
    process.platform === 'win32' ? env.APPDATA : env.XDG_CONFIG_HOME

  const file =
    scope === 'project'
      ? resolve('.devin', 'mcp_config.json')
      : resolve(config || resolve(homedir(), '.config'), 'devin', 'mcp_config.json')

  if (action === 'remove') {
    assert.equal(rest.length, 1)

    return { file, name: rest[0] }
  }

  const [name, boundary, command, ...args] = rest
  assert.equal(boundary, '--')
  assert(command)

  const entry = {
    command,
    ...(args.length > 0 && { args }),
    transport: 'stdio',
  }

  return { file, name, entry }
}
