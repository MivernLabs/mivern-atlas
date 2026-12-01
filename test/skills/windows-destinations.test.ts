import { join, parse } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { skillsSupport } from '../support/index.ts'
import {
  systemVolume,
  windowsOnly,
  windowsTest,
} from '../support/windows-drives.ts'

const { fixture, homeFixture, run } = skillsSupport

// A junction to a volume GUID path reads as a plain folder to the JavaScript
// calls, which return the junction's own path. Atlas compares planned host
// files with Atlas state and with each other in Windows's own spelling too,
// so a host folder that is such a junction cannot hide either overlap.

function windows(...args: string[]) {
  const result = Bun.spawnSync(['cmd', '/c', ...args])
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}

// A volume GUID path to an existing folder, such as \\?\Volume{...}\Users\x.
function guidPath(volume: string, path: string) {
  return `${volume}${path.slice(parse(path).root.length)}`
}

function profile(hosts: string[]) {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  const manifest = join(home, '.atlas/atlas.json')

  writeFileSync(
    manifest,
    JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), hosts }),
  )

  return { cwd, home, scope }
}

const volume = systemVolume()

const volumeSkip =
  volume === undefined ? 'mountvol gives no volume GUID' : undefined

// OpenCode's folder is a junction to Codex's folder, so both AGENTS.md files
// are one file.
windowsTest(
  'two host files that a volume GUID junction makes one file are refused',
  volumeSkip,
  () => {
    const { cwd, home, scope } = profile(['codex', 'opencode'])
    const codex = join(home, '.codex')
    mkdirSync(codex)
    mkdirSync(join(home, '.config'))

    windows(
      'mklink',
      '/J',
      join(home, '.config/opencode'),
      guidPath(volume!, codex),
    )

    const added = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(added.stderr).toContain('Multiple planned destinations overlap')
    expect(added.code).toBe(1)
    expect(existsSync(join(codex, 'AGENTS.md'))).toBe(false)
  },
)

// Claude's folder is a junction to the Atlas state folder, so its guidance
// file would land inside Atlas state.
windowsTest(
  'a host file that a volume GUID junction puts in Atlas state is refused',
  volumeSkip,
  () => {
    const { cwd, home, scope } = profile(['claude'])
    const state = join(home, '.atlas')
    windows('mklink', '/J', join(home, '.claude'), guidPath(volume!, state))

    const added = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(added.stderr).toContain('overlaps Atlas state')
    expect(added.code).toBe(1)
    expect(existsSync(join(state, 'CLAUDE.md'))).toBe(false)
  },
)

// Claude's folder lets the user create files but not list them, so Atlas
// cannot tell whether the new CLAUDE.md would be a mount point. With no skill
// recorded, the write still stops and names the path.
windowsTest(
  'a host file in a folder Atlas cannot list stops the write without skills',
  windowsOnly,
  () => {
    const { cwd, home, scope } = profile(['claude'])
    const claude = join(home, '.claude')
    mkdirSync(claude)
    const user = process.env.USERNAME!
    windows('icacls', claude, '/deny', `${user}:(RD)`)

    try {
      const added = run(cwd, 'add', 'agent-workflow', ...scope)

      expect(added.stderr).toContain(
        'CLAUDE.md on Windows (EPERM). Give Atlas access to every folder along that path, then rerun.',
      )

      expect(added.code).toBe(1)
    } finally {
      windows('icacls', claude, '/remove:d', user)
    }

    expect(existsSync(join(claude, 'CLAUDE.md'))).toBe(false)
  },
)
