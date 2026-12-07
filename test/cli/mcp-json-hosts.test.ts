import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { stripJsonComments } from '../../src/json/index.ts'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const serverArgs = [
  'a b',
  '--scope',
  'inside',
  '--transport',
  'http',
  '',
  '--',
  '$* & | < > %TEST%',
]

const jsonHosts = [
  {
    host: 'cursor',
    projectPath: '.cursor/mcp.json',
    userPath: '.cursor/mcp.json',
    env: {
      supported: true as const,
      expected: {
        TOOLS_TOKEN: '${env:TOOLS_TOKEN}',
        OPTIONAL: '${env:OPTIONAL}',
      },
    },
    fixture: [
      '// Cursor MCP configuration',
      '{',
      '  "extraTop": { "keep": true },',
      '  "mcpServers": {',
      '    // Preserve remote server with OAuth and interpolation',
      '    "remote-api": {',
      '      "url": "https://api.example.com/mcp",',
      '      "headers": {',
      '        "Authorization": "Bearer ${env:REMOTE_TOKEN}"',
      '      },',
      '      "auth": {',
      '        "CLIENT_ID": "${env:MCP_CLIENT_ID}",',
      '        "CLIENT_SECRET": "${env:MCP_CLIENT_SECRET}",',
      '        "scopes": ["read", "write"]',
      '      },',
      '      "customUnknown": "keep-me"',
      '    },',
      '    /* Preserve local envFile server in original order */',
      '    "zebra-local": {',
      '      "type": "stdio",',
      '      "command": "python",',
      '      "args": ["${workspaceFolder}/server.py"],',
      '      "envFile": ".env"',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  },
  {
    host: 'kiro',
    projectPath: '.kiro/settings/mcp.json',
    userPath: '.kiro/settings/mcp.json',
    env: {
      supported: true as const,
      expected: {
        TOOLS_TOKEN: '${TOOLS_TOKEN}',
        OPTIONAL: '${OPTIONAL}',
      },
    },
    fixture: [
      '{',
      '  // Kiro organization sign-in block and remote server',
      '  "identityProvider": {',
      '    "issuer": "https://idp.example.com",',
      '    "clientId": "kiro-client"',
      '  },',
      '  "mcpServers": {',
      '    "remote-kiro": {',
      '      "url": "https://mcp.example.com/mcp",',
      '      "headers": {',
      '        "Authorization": "Bearer ${API_TOKEN}"',
      '      },',
      '      "oauth": {',
      '        "clientId": "figma-client",',
      '        "redirectUri": "http://127.0.0.1:8080/oauth/callback",',
      '        "oauthScopes": ["read"],',
      '        "mode": "auto"',
      '      },',
      '      "disabled": false,',
      '      "autoApprove": ["read_docs"],',
      '      "disabledTools": ["delete_all"]',
      '    },',
      '    "alpha-stdio": {',
      '      "command": "uvx",',
      '      "args": ["mcp-server-fetch"],',
      '      "timeout": 15000',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  },
  {
    host: 'junie',
    projectPath: '.junie/mcp/mcp.json',
    userPath: '.junie/mcp/mcp.json',
    env: {
      supported: false as const,
      reason: 'Junie does not document environment variable expansion',
      shortReason: 'Junie needs a selection without environment references.',
    },
    fixture: [
      '{',
      '  /* Junie MCP configuration with remote timeout and OAuth port */',
      '  "mcpServers": {',
      '    "RemoteServer": {',
      '      "url": "https://mcp.example.com/v1",',
      '      "headers": {',
      '        "Authorization": "Bearer example-token"',
      '      },',
      '      "timeout": 900000,',
      '      "oauth": {',
      '        "clientId": "junie-client",',
      '        "callbackPort": 8080',
      '      }',
      '    },',
      '    "Context7": {',
      '      "command": "npx",',
      '      "args": ["-y", "@upstash/context7-mcp"]',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  },
  {
    host: 'antigravity',
    projectPath: '.agents/mcp_config.json',
    userPath: '.gemini/config/mcp_config.json',
    env: {
      supported: false as const,
      reason: 'Antigravity does not expand environment variables',
      shortReason:
        'Antigravity needs a selection without environment references.',
    },
    fixture: [
      '{',
      '  // Antigravity MCP config with remote serverUrl and eager tools',
      '  "mcpServers": {',
      '    "remote-knowledge": {',
      '      "serverUrl": "https://developerknowledge.googleapis.com/mcp",',
      '      "headers": {',
      '        "X-Goog-Api-Key": "example-key"',
      '      },',
      '      "authProviderType": "google_credentials",',
      '      "timeoutSeconds": 600,',
      '      "enabledTools": ["search_documents"],',
      '      "disabledTools": [],',
      '      "disabled": false',
      '    },',
      '    "sqlite-explorer": {',
      '      "command": "node",',
      '      "args": [],',
      '      "cwd": ".",',
      '      "tools": {',
      '        "read_query": { "eager": true, "background": "off" }',
      '      }',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  },
] as const

function parseJsonc(path: string): Record<string, unknown> {
  return JSON.parse(stripJsonComments(read(path))) as Record<string, unknown>
}

for (const spec of jsonHosts) {
  for (const scope of ['project', 'user'] as const) {
    test(`${spec.host} (${scope}) adds, replaces in place, repairs drift, and removes without invoking any CLI`, () => {
      const fixture = workspace()
      const { cwd, home, run, calls, snapshot } = fixture
      const scopeFlags = scope === 'user' ? ['--scope', 'user'] : []

      if (scope === 'user') expect(run(['init', ...scopeFlags]).code).toBe(0)

      const relativePath = scope === 'user' ? spec.userPath : spec.projectPath
      const file = join(scope === 'user' ? home : cwd, relativePath)
      const base = scope === 'user' ? home : cwd
      const installs = join(base, '.atlas', 'mcp-installs.json')

      const manifest =
        scope === 'user' ? join(home, '.atlas', 'atlas.json') : fixture.manifest

      const envFlags = spec.env.supported
        ? ['--env', 'TOOLS_TOKEN', '--env', 'OPTIONAL']
        : []

      const add = [
        'mcp',
        'add',
        'tools',
        ...scopeFlags,
        '--host',
        spec.host,
        ...envFlags,
        '--',
        'node',
        ...serverArgs,
      ]

      const remove = ['mcp', 'remove', 'tools', ...scopeFlags]

      const beforeDryRun = snapshot()
      const preview = [...add]
      preview.splice(preview.indexOf('--'), 0, '--dry-run')
      const dryRun = run(preview, { PATH: '' })
      expect(dryRun.code).toBe(0)
      expect(dryRun.out).toContain('would install it')
      expect(snapshot()).toEqual(beforeDryRun)

      // Works even with PATH empty because no host CLI is needed.
      const added = run(add, { PATH: '' })
      expect(added.err).toBe('')
      expect(added.code).toBe(0)
      expect(added.out).toContain(`MCP tools (${spec.host})`)
      expect(added.out).toContain('Installed.')

      expect(json(file).mcpServers).toEqual({
        tools: {
          command: 'node',
          args: serverArgs,
          ...(spec.env.supported && { env: spec.env.expected }),
        },
      })

      for (const path of [manifest, file, installs])
        expect(read(path)).not.toContain('test-secret-value')

      expect(json(installs).installs).toEqual([
        expect.objectContaining({
          name: 'tools',
          host: spec.host,
          file,
          scope,
          sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      ])

      const replaced = [
        ...add.slice(0, add.indexOf('--') + 1),
        'node',
        'updated.js',
      ]

      const update = run(replaced, { PATH: '' })
      expect(update.code).toBe(0)
      expect(update.out).toContain('Updated.')

      expect(json(file).mcpServers.tools).toEqual({
        command: 'node',
        args: ['updated.js'],
        ...(spec.env.supported && { env: spec.env.expected }),
      })

      if (scope === 'user')
        expect(run(['sync', ...scopeFlags], { PATH: '' }).code).toBe(0)

      expect(run(['sync', '--check', ...scopeFlags], { PATH: '' }).code).toBe(0)

      const state = read(file)
      const ledger = read(installs)
      rmSync(file)
      const drift = run(['sync', '--check', ...scopeFlags], { PATH: '' })
      expect(drift.code).toBe(3)
      expect(drift.out).toContain(`MCP tools (${spec.host})`)
      expect(existsSync(file)).toBe(false)

      const doctor = run(['doctor', '--json', ...scopeFlags], { PATH: '' })
      const diagnostics: DiagnosticJson[] = JSON.parse(doctor.out)
      const expectedFile = scope === 'user' ? '~/' + relativePath : relativePath

      expect(diagnostics).toContainEqual(
        expect.objectContaining({
          file: expectedFile,
          message: expect.stringContaining(`MCP tools (${spec.host})`),
        }),
      )

      expect(run(['sync', ...scopeFlags], { PATH: '' }).code).toBe(0)
      expect(read(file)).toBe(state)
      expect(read(installs)).toBe(ledger)

      // Matching entry without a local record stays unowned.
      rmSync(installs)
      const unowned = run(['sync', '--check', ...scopeFlags], { PATH: '' })
      expect(unowned.code).toBe(0)
      expect(unowned.out).toContain('no local ownership record')

      writeFileSync(installs, ledger)

      const beforeRemove = snapshot()
      const removePreview = run([...remove, '--dry-run'], { PATH: '' })
      expect(removePreview.code).toBe(0)
      expect(removePreview.out).toContain('would remove it')
      expect(snapshot()).toEqual(beforeRemove)

      const removed = run(remove, { PATH: '' })
      expect(removed.code).toBe(0)
      expect(removed.out).toContain('Removed.')
      expect(json(file).mcpServers).toEqual({})
      expect(json(installs).installs).toEqual([])
      expect(calls()).toEqual([])
    })
  }

  test(`${spec.host} preserves comments, key order, unknown fields, and native remote entries across add, replace, and remove`, () => {
    const { cwd, run, calls } = workspace()
    const file = join(cwd, spec.projectPath)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, spec.fixture)

    const originalDoc = parseJsonc(file)

    const originalServerKeys = Object.keys(
      originalDoc.mcpServers as Record<string, unknown>,
    )

    const add = ['mcp', 'add', 'tools', '--host', spec.host, '--', 'node']
    expect(run([...add, 'v1.js'], { PATH: '' }).code).toBe(0)

    const afterAddText = read(file)
    const afterAddDoc = parseJsonc(file)
    const afterAddServers = afterAddDoc.mcpServers as Record<string, unknown>

    expect(Object.keys(afterAddServers)).toEqual([
      ...originalServerKeys,
      'tools',
    ])

    expect(afterAddDoc).toMatchObject(originalDoc)

    for (const line of spec.fixture
      .split('\n')
      .filter((l) => l.includes('//') || l.includes('/*')))
      expect(afterAddText).toContain(line.trim())

    expect(run([...add, 'v2.js'], { PATH: '' }).code).toBe(0)

    const afterReplaceText = read(file)
    const afterReplaceDoc = parseJsonc(file)

    const afterReplaceServers = afterReplaceDoc.mcpServers as Record<
      string,
      unknown
    >

    expect(Object.keys(afterReplaceServers)).toEqual([
      ...originalServerKeys,
      'tools',
    ])

    expect(afterReplaceServers.tools).toEqual({
      command: 'node',
      args: ['v2.js'],
    })

    expect(afterReplaceDoc).toMatchObject(originalDoc)

    for (const line of spec.fixture
      .split('\n')
      .filter((l) => l.includes('//') || l.includes('/*')))
      expect(afterReplaceText).toContain(line.trim())

    expect(run(['mcp', 'remove', 'tools'], { PATH: '' }).code).toBe(0)

    const afterRemoveText = read(file)
    expect(parseJsonc(file)).toEqual(originalDoc)

    expect(
      Object.keys(
        (parseJsonc(file).mcpServers as Record<string, unknown>) ?? {},
      ),
    ).toEqual(originalServerKeys)

    for (const line of spec.fixture
      .split('\n')
      .filter((l) => l.includes('//') || l.includes('/*')))
      expect(afterRemoveText).toContain(line.trim())

    expect(calls()).toEqual([])
  })

  test(`${spec.host} leaves unrecorded conflicts and edited entries untouched`, () => {
    const { cwd, installs, run, calls, snapshot } = workspace()
    const file = join(cwd, spec.projectPath)
    mkdirSync(dirname(file), { recursive: true })
    save(file, { mcpServers: { tools: { command: 'manual' } } })

    const add = [
      'mcp',
      'add',
      'tools',
      '--host',
      spec.host,
      '--',
      'node',
      'tools.js',
    ]

    const beforeConflict = snapshot()
    const conflict = run(add, { PATH: '' })
    expect(conflict.code).toBe(1)
    expect(conflict.err).toContain('Conflict.')
    expect(snapshot()).toEqual(beforeConflict)

    rmSync(file)
    expect(run(add, { PATH: '' }).code).toBe(0)
    save(file, { mcpServers: { tools: { command: 'edited' } } })
    const editedContent = read(file)

    const check = run(['sync', '--check'], { PATH: '' })
    expect(check.code).toBe(1)
    expect(check.err).toContain('Edited entry.')

    const removed = run(['mcp', 'remove', 'tools'], { PATH: '' })
    expect(removed.code).toBe(0)
    expect(removed.out).toContain('Left the edited entry in place')
    expect(read(file)).toBe(editedContent)
    expect(json(installs).installs).toEqual([])
    expect(calls()).toEqual([])
  })
}

for (const spec of jsonHosts) {
  if (spec.env.supported) continue

  const refusedEnv = spec.env

  test(`${spec.host} refuses --env explicitly and skips it as a default host while preserving existing installs`, () => {
    const { cwd, manifest, run, calls, snapshot } = workspace()
    const addBase = ['mcp', 'add', 'tools', '--host', spec.host]

    expect(run([...addBase, '--host', 'cursor', '--', 'node']).code).toBe(0)

    const before = snapshot()

    const refused = run([
      ...addBase,
      '--env',
      'TOOLS_TOKEN',
      '--',
      'node',
      'tools.js',
    ])

    expect(refused.code).toBe(1)
    expect(refused.err).toContain('Unsupported host or scope.')
    expect(refused.err).toContain(refusedEnv.reason)
    expect(snapshot()).toEqual(before)

    // Default host selection skips the host with shortReason when --env is given.
    expect(run(['mcp', 'remove', 'tools']).code).toBe(0)
    rmSync(join(cwd, spec.projectPath))
    save(manifest, { ...json(manifest), hosts: [spec.host, 'cursor'] })

    const defaultAdd = run([
      'mcp',
      'add',
      'tools',
      '--env',
      'TOOLS_TOKEN',
      '--',
      'node',
    ])

    expect(defaultAdd.code).toBe(0)
    expect(defaultAdd.out).toContain(refusedEnv.shortReason)
    expect(existsSync(join(cwd, spec.projectPath))).toBe(false)

    expect(json(join(cwd, '.cursor', 'mcp.json')).mcpServers.tools).toEqual({
      command: 'node',
      env: { TOOLS_TOKEN: '${env:TOOLS_TOKEN}' },
    })

    expect(calls()).toEqual([])
  })
}

test('Antigravity user scope never touches Gemini CLI files and isolates --home', () => {
  const { home, root, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const geminiSettings = join(home, '.gemini', 'settings.json')
  const geminiTrust = join(home, '.gemini', 'trustedFolders.json')
  const geminiMd = join(home, '.gemini', 'GEMINI.md')
  mkdirSync(join(home, '.gemini'), { recursive: true })
  writeFileSync(geminiSettings, '{"theme":"dark"}\n')
  writeFileSync(geminiTrust, '{"/tmp":"TRUST_FOLDER"}\n')
  writeFileSync(geminiMd, '# Keep Gemini CLI instructions\n')

  expect(
    run([
      'mcp',
      'add',
      'tools',
      ...scope,
      '--host',
      'antigravity',
      '--',
      'node',
    ]).code,
  ).toBe(0)

  expect(
    json(join(home, '.gemini', 'config', 'mcp_config.json')).mcpServers.tools,
  ).toEqual({ command: 'node' })

  expect(read(geminiSettings)).toBe('{"theme":"dark"}\n')
  expect(read(geminiTrust)).toBe('{"/tmp":"TRUST_FOLDER"}\n')
  expect(read(geminiMd)).toBe('# Keep Gemini CLI instructions\n')

  // Verify --home writes to the selected home only.
  const selected = join(root, 'selected-home')
  mkdirSync(selected)
  const alt = [...scope, '--home', selected]
  expect(run(['init', ...alt]).code).toBe(0)

  expect(
    run(['mcp', 'add', 'alt', ...alt, '--host', 'antigravity', '--', 'node'])
      .code,
  ).toBe(0)

  expect(
    json(join(selected, '.gemini', 'config', 'mcp_config.json')).mcpServers.alt,
  ).toEqual({ command: 'node' })

  expect(
    json(join(home, '.gemini', 'config', 'mcp_config.json')).mcpServers.alt,
  ).toBeUndefined()
})

test('Antigravity project .agents/mcp_config.json coexists with .agents/skills and guidance', () => {
  const { cwd, run } = workspace()
  const skillSource = join(cwd, 'local-skill')
  mkdirSync(skillSource)

  writeFileSync(
    join(skillSource, 'SKILL.md'),
    '---\nname: local-skill\ndescription: Local skill.\n---\n\nBody.\n',
  )

  expect(run(['skill', 'add', './local-skill']).code).toBe(0)

  expect(
    existsSync(join(cwd, '.agents', 'skills', 'local-skill', 'SKILL.md')),
  ).toBe(true)

  expect(
    run(['mcp', 'add', 'tools', '--host', 'antigravity', '--', 'node', 's.js'])
      .code,
  ).toBe(0)

  expect(existsSync(join(cwd, '.agents', 'mcp_config.json'))).toBe(true)
  expect(run(['sync', '--check']).code).toBe(0)
  expect(run(['doctor']).code).toBe(0)

  expect(run(['skill', 'remove', 'local-skill']).code).toBe(0)
  expect(existsSync(join(cwd, '.agents', 'mcp_config.json'))).toBe(true)

  expect(
    json(join(cwd, '.agents', 'mcp_config.json')).mcpServers.tools,
  ).toEqual({
    command: 'node',
    args: ['s.js'],
  })

  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)
  expect(json(join(cwd, '.agents', 'mcp_config.json')).mcpServers).toEqual({})
})

test('adds mcpServers into an existing JSON file without mcpServers, preserves CRLF, and handles removing first/middle/last/only entries', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  writeFileSync(
    file,
    '{\r\n  // Keep top comment\r\n  "extra": "é 😀"\r\n}\r\n',
  )

  expect(
    run(['mcp', 'add', 'first', '--host', 'cursor', '--', 'node', '1.js']).code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'middle', '--host', 'cursor', '--', 'node', '2.js'])
      .code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'last', '--host', 'cursor', '--', 'node', '3.js']).code,
  ).toBe(0)

  const withThree = read(file)
  expect(withThree).toContain('\r\n')
  expect(withThree).toContain('// Keep top comment')

  expect(
    Object.keys(parseJsonc(file).mcpServers as Record<string, unknown>),
  ).toEqual(['first', 'middle', 'last'])

  // Remove middle, then first, then last.
  expect(run(['mcp', 'remove', 'middle']).code).toBe(0)

  expect(
    Object.keys(parseJsonc(file).mcpServers as Record<string, unknown>),
  ).toEqual(['first', 'last'])

  expect(run(['mcp', 'remove', 'first']).code).toBe(0)

  expect(
    Object.keys(parseJsonc(file).mcpServers as Record<string, unknown>),
  ).toEqual(['last'])

  expect(run(['mcp', 'remove', 'last']).code).toBe(0)
  expect(parseJsonc(file)).toEqual({ extra: 'é 😀', mcpServers: {} })
  expect(read(file)).toContain('// Keep top comment')
})

test('refuses symlinked project folder, symlinked config file, and concurrent edits during staging', () => {
  const { cwd, installs, root, run } = workspace()
  const add = ['mcp', 'add', 'tools', '--host', 'antigravity', '--', 'node']

  // Symlinked .agents directory must be refused.
  const externalDir = join(root, 'external-agents')
  mkdirSync(externalDir)

  symlinkSync(
    externalDir,
    join(cwd, '.agents'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const linkedDir = run([...add, 'old.js'])
  expect(linkedDir.code).toBe(1)
  expect(linkedDir.err).toContain('symlink')
  rmSync(join(cwd, '.agents'))

  // Symlinked config file must be refused.
  expect(run([...add, 'old.js']).code).toBe(0)
  const file = join(cwd, '.agents', 'mcp_config.json')
  const original = read(file)
  const record = read(installs)
  const externalFile = join(root, 'target-mcp.json')
  renameSync(file, externalFile)
  symlinkSync(externalFile, file, 'file')

  const linkedFile = run([...add, 'new.js'])
  expect(linkedFile.code).toBe(1)
  expect(linkedFile.err).toContain('symlink')
  expect(lstatSync(file).isSymbolicLink()).toBe(true)
  expect(read(externalFile)).toBe(original)
  expect(read(installs)).toBe(record)

  // Restore standalone file and test concurrent edit during staging.
  rmSync(file)
  renameSync(externalFile, file)
  const external = read(file) + ' '
  const preload = join(root, 'edit-json-during-stage.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const write = fs.writeFileSync
    mock.module('node:fs', () => ({ ...fs, writeFileSync(path, value, options) {
      if (typeof path === 'number' && Buffer.isBuffer(value) && value.includes('"new.js"'))
        write(${JSON.stringify(file)}, ${JSON.stringify(external)})
      write(path, value, options)
    } }))
  `,
  )

  const raced = run([...add, 'new.js'], undefined, preload)
  expect(raced.code).toBe(1)
  expect(raced.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(external)
  expect(read(installs)).toBe(record)

  expect(
    readdirSync(join(cwd, '.agents')).some((name) =>
      name.startsWith('.atlas-write-'),
    ),
  ).toBe(false)

  expect(run(['sync']).out).toContain('Updated.')
  expect(json(file).mcpServers.tools.args).toEqual(['new.js'])
})
