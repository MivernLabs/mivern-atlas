import { join, parse } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../../support/child-environment.ts'
import { DestinationPlan } from '../../../src/files/index.ts'
import { skillsSupport } from '../../support/index.ts'
import {
  systemVolume,
  windowsOnly,
  windowsTest,
} from '../../support/windows-drives.ts'

const { fixture, homeFixture, localSkill, run } = skillsSupport

// A junction to a volume GUID path reads as a plain folder to the JavaScript
// calls, which return the junction's own path. Atlas compares planned host
// files and skill copies with Atlas state and with each other in Windows's
// own spelling too, so a folder that is such a junction cannot hide either
// overlap.

function windows(...args: string[]) {
  const result = Bun.spawnSync(['cmd', '/c', ...args], {
    env: childEnvironment({}),
  })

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

// Codex's skill folder sits in ~/.agents, which is a junction to the Atlas
// state folder, so the skill copy would land inside Atlas state.
windowsTest(
  'a skill copy that a volume GUID junction puts in Atlas state is refused',
  volumeSkip,
  () => {
    const { cwd, home, scope } = profile(['codex'])
    localSkill(cwd)
    const state = join(home, '.atlas')
    windows('mklink', '/J', join(home, '.agents'), guidPath(volume!, state))

    const added = run(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      ...scope,
    )

    expect(added.stderr).toContain('overlaps Atlas state')
    expect(added.code).toBe(1)
    expect(existsSync(join(state, 'skills'))).toBe(false)
  },
)

// Claude's skill folder is a junction to Codex's skill folder, so both
// copies of the skill are one folder.
windowsTest(
  'two skill copies that a volume GUID junction makes one folder are refused',
  volumeSkip,
  () => {
    const { cwd, home, scope } = profile(['codex', 'claude'])
    localSkill(cwd)
    const agents = join(home, '.agents/skills')
    mkdirSync(agents, { recursive: true })
    mkdirSync(join(home, '.claude'))

    windows(
      'mklink',
      '/J',
      join(home, '.claude/skills'),
      guidPath(volume!, agents),
    )

    const added = run(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
      ...scope,
    )

    expect(added.stderr).toContain('Multiple planned destinations overlap')
    expect(added.code).toBe(1)
    expect(existsSync(join(agents, 'review-check'))).toBe(false)
  },
)

// Codex's skill folder lets the user create folders but not list them, so
// Atlas cannot tell whether the new copy's path would be a mount point. The
// skill install stops and names the path.
windowsTest(
  'a skill copy in a folder Atlas cannot list stops the install',
  windowsOnly,
  () => {
    const { cwd, home, scope } = profile(['codex'])
    localSkill(cwd)
    const agents = join(home, '.agents/skills')
    mkdirSync(agents, { recursive: true })
    const user = process.env.USERNAME!
    windows('icacls', agents, '/deny', `${user}:(RD)`)

    try {
      const added = run(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        ...scope,
      )

      expect(added.stderr).toContain(
        'review-check on Windows (EPERM). Give Atlas access to every folder along that path, then rerun.',
      )

      expect(added.code).toBe(1)
    } finally {
      windows('icacls', agents, '/remove:d', user)
    }

    expect(existsSync(join(agents, 'review-check'))).toBe(false)
  },
)

// Sync plans guidance before skills in one plan. A new skill copy whose
// folder is a junction to Codex's folder would hold Codex's AGENTS.md.
windowsTest(
  'a skill copy that a volume GUID junction makes hold a host file is refused',
  volumeSkip,
  () => {
    const home = homeFixture()
    const codex = join(home, '.codex')
    const guidance = join(codex, 'AGENTS.md')
    const copy = join(home, '.agents/skills/review-check')
    mkdirSync(codex)
    mkdirSync(join(home, '.agents/skills'), { recursive: true })
    windows('mklink', '/J', copy, guidPath(volume!, codex))

    const plan = new DestinationPlan(home)
    plan.add(guidance, guidance)
    plan.refuse({ paths: [], marker: '.atlas-skill.json', home: [home] })

    expect(() => plan.add(copy, copy)).toThrow(
      'Multiple planned destinations overlap',
    )
  },
)
