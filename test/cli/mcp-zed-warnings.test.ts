import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { mcpFixtures } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const add = ['mcp', 'add', 'tools', '--host', 'zed', '--', 'node', 'tools.js']

function projectSettings(cwd: string, text: string): string {
  const file = join(cwd, '.zed', 'settings.json')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)

  return file
}

test('Zed warns about an override of the managed entry in add, list, sync --check and doctor', () => {
  const { cwd, run } = workspace()

  const file = projectSettings(
    cwd,
    `{
  "macos": { "context_servers": { "tools": { "command": "mac-only" } } },
}
`,
  )

  const warning =
    'Zed reads macos.context_servers.tools in .zed/settings.json instead of the entry Atlas manages.'

  const added = run(add)
  expect(added.code).toBe(0)
  expect(added.err).toContain(`MCP tools (zed)  Warning. ${warning}`)

  const listed = run(['mcp', 'list'])
  // The warning mark takes the place of the two-space row indent.
  expect(listed.err).toContain(`! Warning  zed: ${warning}`)
  expect(listed.out).toContain('\n  Hosts    zed\n')

  expect(JSON.parse(run(['mcp', 'list', '--json']).out)[0].warnings).toEqual([
    { host: 'zed', file: '.zed/settings.json', message: warning },
  ])

  const check = run(['sync', '--check'])
  expect(check.code).toBe(0)
  expect(check.err.split(warning)).toHaveLength(2)

  const doctor = run(['doctor', '--json'])

  expect(JSON.parse(doctor.out)).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      message: expect.stringContaining(warning),
    }),
  )

  const profile = `{
  "profiles": { "work": { "settings": { "context_servers": { "tools": {} } } } },
  "context_servers": { "tools": { "command": "node", "args": ["tools.js"] } },
}
`

  writeFileSync(file, profile)

  expect(run(['sync', '--check']).err).toContain(
    'Zed reads profiles.work.settings.context_servers.tools',
  )
})
