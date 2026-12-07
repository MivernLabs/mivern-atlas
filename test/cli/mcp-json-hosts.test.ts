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
import { portablePath } from '../../src/files/index.ts'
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
    type: 'stdio' as const,
    envRefusal: {
      reason:
        'Cursor documents ${env:VAR} but not whether it ever saves expanded values to mcp.json.',
      shortReason: 'Cursor needs a selection without environment references.',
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
    type: undefined,
    envRefusal: {
      reason:
        'Kiro expands only variables approved in its settings and does not document whether it saves expanded values.',
      shortReason: 'Kiro needs a selection without environment references.',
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
    type: undefined,
    envRefusal: {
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
    type: undefined,
    envRefusal: {
      reason:
        'Antigravity does not document environment variable expansion in project or user MCP config files.',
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

      const add = [
        'mcp',
        'add',
        'tools',
        ...scopeFlags,
        '--host',
        spec.host,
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
          ...(spec.type !== undefined && { type: spec.type }),
          command: 'node',
          args: serverArgs,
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
        ...(spec.type !== undefined && { type: spec.type }),
        command: 'node',
        args: ['updated.js'],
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
      ...(spec.type !== undefined && { type: spec.type }),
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

  test(`${spec.host} refuses --env explicitly and skips it as a default host while preserving existing installs`, () => {
    const { cwd, manifest, run, calls, snapshot } = workspace()
    const addBase = ['mcp', 'add', 'tools', '--host', spec.host]

    expect(run([...addBase, '--host', 'claude', '--', 'node']).code).toBe(0)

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
    expect(refused.err).toContain(spec.envRefusal.reason)
    expect(snapshot()).toEqual(before)

    // Default host selection skips the host with shortReason when --env is given.
    expect(run(['mcp', 'remove', 'tools']).code).toBe(0)
    rmSync(join(cwd, spec.projectPath))
    save(manifest, { ...json(manifest), hosts: [spec.host, 'claude'] })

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
    expect(defaultAdd.out).toContain(spec.envRefusal.shortReason)
    expect(existsSync(join(cwd, spec.projectPath))).toBe(false)
    expect(calls().map((argv) => argv[1])).toEqual(['add', 'remove', 'add'])
  })
}

test('replace edits only changed members inside the entry, preserving inner comments and key order', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  // Reorder keys so args comes before command and add comments inside the entry.
  // entryHash ignores key order and comments, so Atlas still owns this entry.
  writeFileSync(
    file,
    [
      '{',
      '  "mcpServers": {',
      '    "tools": {',
      '      // keep args comment',
      '      "args": ["old.js"],',
      '      // keep command comment',
      '      "command": "node",',
      '      "type": "stdio"',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect(run(['sync', '--check']).code).toBe(0)

  const updated = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
    'new.js',
  ])

  expect(updated.code).toBe(0)
  expect(updated.out).toContain('Updated.')

  const afterUpdate = read(file)
  expect(afterUpdate).toContain('// keep args comment')
  expect(afterUpdate).toContain('// keep command comment')

  expect(afterUpdate.indexOf('"args"')).toBeLessThan(
    afterUpdate.indexOf('"command"'),
  )

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node', args: ['new.js'] },
  })

  // Drop args entirely and verify comments and remaining fields survive.
  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node']).code,
  ).toBe(0)

  const afterDrop = read(file)
  expect(afterDrop).toContain('// keep args comment')
  expect(afterDrop).toContain('// keep command comment')

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node' },
  })

  // Re-add args and verify comments still survive.
  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'again.js'])
      .code,
  ).toBe(0)

  const afterReadd = read(file)
  expect(afterReadd).toContain('// keep args comment')
  expect(afterReadd).toContain('// keep command comment')

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node', args: ['again.js'] },
  })
})

test('remove refuses a concurrent edit that lands between the plan check and the removal read', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  const edited =
    JSON.stringify(
      { mcpServers: { tools: { type: 'stdio', command: 'manual-edit' } } },
      null,
      2,
    ) + '\n'

  const record = read(installs)
  const preload = join(root, 'edit-before-remove.ts')

  // Overwrite the file right after apply.ts reads it and before removeJsonMcpEntry reads it.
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
        if (path === ${JSON.stringify(file)}) {
          reads++
          // Read 1: plan inspection, read 2: duplicate check, read 3: apply.ts pre-remove read.
          if (reads === 3) fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(edited)})
        }
        return result
      },
    }))
  `,
  )

  const removed = run(['mcp', 'remove', 'tools'], undefined, preload)
  expect(removed.code).toBe(1)
  expect(removed.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(edited)
  expect(read(installs)).toBe(record)
})

test('duplicate server names in mcpServers are reported in inspection and refused for add, replace, and remove', () => {
  const { cwd, installs, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'v1.js'])
      .code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'other', '--host', 'cursor', '--', 'node', 'other.js'])
      .code,
  ).toBe(0)

  const ambiguous = [
    '{',
    '  "mcpServers": {',
    '    "tools": { "type": "stdio", "command": "manual" },',
    '    "tools": { "type": "stdio", "command": "node", "args": ["v1.js"] },',
    '    "other": { "type": "stdio", "command": "node", "args": ["other.js"] }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, ambiguous)

  const check = run(['sync', '--check'])
  expect(check.code).toBe(1)
  expect(check.err).toContain('appears more than once in mcpServers')

  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.out)).toContainEqual(
    expect.objectContaining({
      file: '.cursor/mcp.json',
      level: 'fail',
      message: expect.stringContaining('appears more than once in mcpServers'),
    }),
  )

  const replaceRefused = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
    'v2.js',
  ])

  expect(replaceRefused.code).toBe(1)
  expect(replaceRefused.err).toContain('appears more than once in mcpServers')
  expect(read(file)).toBe(ambiguous)

  const removeRefused = run(['mcp', 'remove', 'tools'])
  expect(removeRefused.code).toBe(1)
  expect(removeRefused.err).toContain('appears more than once in mcpServers')
  expect(read(file)).toBe(ambiguous)
  expect(json(installs).installs).toHaveLength(2)

  // Unrelated server in the same file can still be updated.
  const otherUpdated = run([
    'mcp',
    'add',
    'other',
    '--host',
    'cursor',
    '--',
    'node',
    'other-v2.js',
  ])

  expect(otherUpdated.code).toBe(0)
  expect(otherUpdated.out).toContain('Updated.')
  expect(read(file)).toContain('"command": "manual"')

  // Duplicate unowned entry is also refused on add.
  const duplicateUnowned = [
    '{',
    '  "mcpServers": {',
    '    "dup": { "type": "stdio", "command": "a" },',
    '    "dup": { "type": "stdio", "command": "b" }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, duplicateUnowned)

  const addRefused = run([
    'mcp',
    'add',
    'dup',
    '--host',
    'cursor',
    '--',
    'node',
  ])

  expect(addRefused.code).toBe(1)
  expect(addRefused.err).toContain('appears more than once in mcpServers')
  expect(read(file)).toBe(duplicateUnowned)
})

test('hosts linked to the same file fail when their entry formats differ and share a single write when they match', () => {
  const { home, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const kiroDir = join(home, '.kiro', 'settings')
  mkdirSync(kiroDir, { recursive: true })

  // Link ~/.cursor -> ~/.kiro/settings: Cursor writes type: "stdio", Kiro omits type.
  symlinkSync(
    kiroDir,
    join(home, '.cursor'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const conflict = run([
    'mcp',
    'add',
    'tools',
    ...scope,
    '--host',
    'cursor',
    '--host',
    'kiro',
    '--',
    'node',
    's.js',
  ])

  expect(conflict.code).toBe(1)
  expect(conflict.out).toContain('MCP tools (cursor)')
  expect(conflict.out).toContain('Installed.')
  expect(conflict.err).toContain('MCP tools (kiro)')
  expect(conflict.err).toContain('shared with cursor')

  expect(json(join(kiroDir, 'mcp.json')).mcpServers.tools).toEqual({
    type: 'stdio',
    command: 'node',
    args: ['s.js'],
  })

  expect(run(['mcp', 'remove', 'tools', ...scope]).code).toBe(0)

  // Link ~/.junie/mcp -> ~/.kiro/settings: Junie and Kiro expect identical entries.
  mkdirSync(join(home, '.junie'), { recursive: true })

  symlinkSync(
    kiroDir,
    join(home, '.junie', 'mcp'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const shared = run([
    'mcp',
    'add',
    'shared',
    ...scope,
    '--host',
    'junie',
    '--host',
    'kiro',
    '--',
    'node',
    's.js',
  ])

  expect(shared.code).toBe(0)
  expect(shared.out).toContain('MCP shared (junie)')
  expect(shared.out).toContain('MCP shared (kiro)')

  expect(json(join(kiroDir, 'mcp.json')).mcpServers.shared).toEqual({
    command: 'node',
    args: ['s.js'],
  })

  expect(run(['sync', ...scope]).code).toBe(0)
  expect(run(['sync', '--check', ...scope]).code).toBe(0)
})

test('user-scope link pointing outside home prints both the link path and its target', () => {
  const { home, root, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const outside = join(root, 'outside-cursor')
  mkdirSync(outside)

  symlinkSync(
    outside,
    join(home, '.cursor'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const refused = run([
    'mcp',
    'add',
    'tools',
    ...scope,
    '--host',
    'cursor',
    '--',
    'node',
  ])

  expect(refused.code).toBe(1)

  expect(refused.err).toContain(
    `${portablePath(join(home, '.cursor', 'mcp.json'))} -> ${portablePath(join(outside, 'mcp.json'))}`,
  )

  expect(existsSync(join(outside, 'mcp.json'))).toBe(false)
})

test('removes a trailing same-line comment with the entry while preserving comments on other lines', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.kiro', 'settings', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'kiro', '--', 'node', 't.js']).code,
  ).toBe(0)

  writeFileSync(
    file,
    [
      '{',
      '  "mcpServers": {',
      '    // keep alpha comment',
      '    "alpha": { "command": "a" }, // keep alpha trailing',
      '    "tools": { "command": "node", "args": ["t.js"] }, // drop with tools',
      '    // keep beta comment',
      '    "beta": { "command": "b" }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)

  const after = read(file)
  expect(after).not.toContain('drop with tools')
  expect(after).toContain('// keep alpha comment')
  expect(after).toContain('// keep alpha trailing')
  expect(after).toContain('// keep beta comment')

  expect(parseJsonc(file).mcpServers).toEqual({
    alpha: { command: 'a' },
    beta: { command: 'b' },
  })
})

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
