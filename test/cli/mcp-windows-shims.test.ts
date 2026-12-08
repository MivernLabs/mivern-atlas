import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const fake = join(import.meta.dir, '../fixtures/fake-mcp-host.mjs')
const scope = ['--scope', 'user']
const args = ['-s', 'project', 'a b', '', '--', '%USERPROFILE% & | >']

const cases = [
  { host: 'gemini', pkg: '@google/gemini-cli', path: '.gemini/settings.json' },
  { host: 'copilot', pkg: '@github/copilot', path: '.copilot/mcp-config.json' },
  { host: 'codex', pkg: '@openai/codex', path: '.codex/config.toml' },
] as const

function nodeDirectory(): string {
  const node = Bun.which('node.exe')

  if (!node)
    throw new Error('Node.js is required for the Windows npm shim test.')

  return dirname(node)
}

function npmLayout(prefix: string, host: string, pkg: string) {
  const packageDir = join(prefix, 'node_modules', pkg)
  const script = join(packageDir, 'bundle', 'cli.mjs')
  mkdirSync(dirname(script), { recursive: true })

  writeFileSync(
    join(prefix, host + '.cmd'),
    '@echo The batch script must never be run.\r\n@exit /b 19\r\n',
  )

  function setBin(entry: string): void {
    save(join(packageDir, 'package.json'), {
      name: pkg,
      bin: { [host]: entry },
    })
  }

  // The Codex npm loader starts a native executable. Use the fixture Bun
  // launcher here so its TOML code runs with the same arguments.
  const source =
    host === 'codex'
      ? `
        import { spawnSync } from 'node:child_process'
        const { env } = process
        const child = spawnSync(
          env.ATLAS_TEST_MCP_BUN,
          [env.ATLAS_TEST_MCP_FAKE, ...process.argv.slice(2)],
          { stdio: 'inherit', env: { ...env, ATLAS_TEST_MCP_HOST: 'codex' } },
        )
        process.exit(child.status ?? 1)
      `
      : `process.env.ATLAS_TEST_MCP_HOST = '${host}'\n` + read(fake)

  writeFileSync(script, source)

  if (host !== 'codex')
    copyFileSync(
      join(dirname(fake), 'fake-mcp-invocation.mjs'),
      join(dirname(script), 'fake-mcp-invocation.mjs'),
    )

  setBin('bundle/cli.mjs')

  return { packageDir, script, setBin }
}

for (const { host, pkg, path } of cases) {
  test.skipIf(process.platform !== 'win32')(
    `${host} prefers a native executable and runs a valid npm bin without the shell`,
    () => {
      const { bin, root, home, run, calls } = workspace()
      const nodeDir = nodeDirectory()
      const prefix = join(root, 'global npm prefix')
      const { setBin } = npmLayout(prefix, host, pkg)

      // Prove native lookup wins even when the shim is earlier on PATH.
      setBin('missing.mjs')
      expect(run(['init', ...scope]).code).toBe(0)

      const command = [
        'mcp',
        'add',
        'native',
        ...scope,
        '--host',
        host,
        '--',
        'node',
        ...args,
      ]

      const native = run(command, {
        PATH: [prefix, bin, nodeDir].join(delimiter),
      })

      expect(native.err).toBe('')
      expect(native.code).toBe(0)
      expect(calls()).toHaveLength(1)

      setBin('bundle/cli.mjs')
      const npmCommand = [...command]
      npmCommand[2] = 'npm'

      const applied = run(npmCommand, {
        PATH: [prefix, nodeDir].join(delimiter),
      })

      expect(applied.err).toBe('')
      expect(applied.code).toBe(0)

      const config = join(home, path)

      const actual =
        host === 'codex'
          ? (
              Bun.TOML.parse(read(config)) as {
                mcp_servers: { npm: { args: unknown } }
              }
            ).mcp_servers.npm
          : json(config).mcpServers.npm

      expect(actual.args).toEqual(args)
      expect(calls()).toHaveLength(2)
    },
  )
}

test.skipIf(process.platform !== 'win32')(
  'rejects missing Node.js and invalid npm bin paths',
  () => {
    const { root, run, calls } = workspace()
    const nodeDir = nodeDirectory()
    const { host, pkg } = cases[0]
    const prefix = join(root, 'global npm prefix')
    const { packageDir, script, setBin } = npmLayout(prefix, host, pkg)
    expect(run(['init', ...scope]).code).toBe(0)

    const command = [
      'mcp',
      'add',
      'tools',
      ...scope,
      '--host',
      host,
      '--',
      'node',
    ]

    const missing = run(command, { PATH: prefix })
    expect(missing.code).toBe(1)
    expect(missing.err).toContain('Install Node.js and reinstall')

    const outside = join(prefix, 'outside')
    mkdirSync(outside)
    copyFileSync(script, join(outside, 'entry.mjs'))
    symlinkSync(outside, join(packageDir, 'linked'), 'junction')
    const patch = { PATH: [prefix, nodeDir].join(delimiter) }

    for (const entry of [
      'missing.mjs',
      '../../../outside/entry.mjs',
      'linked/entry.mjs',
      script,
      'bundle/cli\0.mjs',
    ]) {
      setBin(entry)
      const unavailable = run(command, patch)
      expect(unavailable.code).toBe(1)
      expect(unavailable.err).toContain('Host unavailable.')
    }

    expect(calls()).toEqual([])
  },
)

test.skipIf(process.platform !== 'win32')(
  'ignores a shim, bin entry or Node.js executable planted in the project',
  () => {
    const { bin, cwd, root, run, calls } = workspace()
    const nodeDir = nodeDirectory()
    const { host, pkg } = cases[0]
    const projectPrefix = join(cwd, 'bin')
    npmLayout(projectPrefix, host, pkg)
    copyFileSync(join(bin, 'gemini.exe'), join(projectPrefix, 'node.exe'))

    const globalPrefix = join(root, 'global npm prefix')
    const { packageDir } = npmLayout(globalPrefix, host, pkg)
    const command = ['mcp', 'add', 'tools', '--host', host, '--', 'node']

    for (const path of [
      [projectPrefix, nodeDir],
      [globalPrefix, projectPrefix],
    ]) {
      const result = run(command, { PATH: path.join(delimiter) })
      expect(result.code).toBe(1)
      expect(result.err).toContain('Host unavailable.')
    }

    // The shim itself is global but its package resolves to a project directory.
    const linkedPrefix = join(root, 'linked npm prefix')
    const linkedPackage = join(linkedPrefix, 'node_modules', pkg)
    mkdirSync(dirname(linkedPackage), { recursive: true })

    copyFileSync(
      join(globalPrefix, host + '.cmd'),
      join(linkedPrefix, host + '.cmd'),
    )

    symlinkSync(
      join(projectPrefix, 'node_modules', pkg),
      linkedPackage,
      'junction',
    )

    expect(
      run(command, { PATH: [linkedPrefix, nodeDir].join(delimiter) }).err,
    ).toContain('Host unavailable.')

    expect(read(join(packageDir, 'package.json'))).toContain('bundle/cli.mjs')
    expect(calls()).toEqual([])
  },
)
