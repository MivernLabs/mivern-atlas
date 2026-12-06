import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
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
] as const

for (const { host, pkg, path } of cases) {
  test.skipIf(process.platform !== 'win32')(
    `${host} prefers a native executable and runs a valid npm bin without the shell`,
    () => {
      const { bin, root, home, run, calls } = workspace()
      const node = Bun.which('node.exe')

      if (!node)
        throw new Error('Node.js is required for the Windows npm shim test.')

      const prefix = join(root, 'global npm prefix')
      const packageDir = join(prefix, 'node_modules', pkg)
      const script = join(packageDir, 'bundle', 'cli.mjs')
      const shim = join(prefix, host + '.cmd')
      mkdirSync(dirname(script), { recursive: true })

      writeFileSync(
        shim,
        '@echo The batch script must never be run.\r\n@exit /b 19\r\n',
      )

      // An invalid bin proves native lookup wins even when the shim is earlier on PATH.
      save(join(packageDir, 'package.json'), {
        name: pkg,
        bin: { [host]: 'missing.mjs' },
      })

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
        PATH: [prefix, bin, dirname(node)].join(delimiter),
      })

      expect(native.err).toBe('')
      expect(native.code).toBe(0)
      expect(calls()).toHaveLength(1)

      const patch = { PATH: [prefix, dirname(node)].join(delimiter) }
      const npmCommand = [...command]
      npmCommand[2] = 'npm'
      const unavailable = run(npmCommand, patch)
      expect(unavailable.code).toBe(1)

      expect(unavailable.err).toContain(
        'reinstall ' + pkg + ' globally with npm',
      )

      expect(calls()).toHaveLength(1)

      const outside = join(prefix, 'outside.mjs')
      copyFileSync(fake, outside)

      save(join(packageDir, 'package.json'), {
        name: pkg,
        bin: { [host]: '../../../outside.mjs' },
      })

      expect(run(npmCommand, patch).err).toContain('Host unavailable.')
      expect(calls()).toHaveLength(1)

      writeFileSync(
        script,
        `process.env.ATLAS_TEST_MCP_HOST = '${host}'\n` + read(fake),
      )

      save(join(packageDir, 'package.json'), {
        name: pkg,
        bin: { [host]: 'bundle/cli.mjs' },
      })

      const applied = run(npmCommand, patch)
      expect(applied.err).toBe('')
      expect(applied.code).toBe(0)
      expect(json(join(home, path)).mcpServers.npm.args).toEqual(args)
      expect(calls()).toHaveLength(2)
    },
  )
}
