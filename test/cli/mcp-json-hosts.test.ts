import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { jsonHosts, serverArgs } from '../support/mcp-json-hosts.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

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
