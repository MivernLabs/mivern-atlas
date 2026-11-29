import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { allHosts, coverSkillDirs } from '../../src/hosts/index.ts'
import {
  addHostBinary,
  childEnvironment,
  homesSupport,
} from '../support/index.ts'

const { homeDirectory, homeTest, test } = homesSupport

test('uses the fewest skill directories and prefers shared directories', () => {
  expect(coverSkillDirs(allHosts, 'project')).toEqual([
    '.agents/skills',
    '.claude/skills',
    '.kiro/skills',
  ])

  expect(coverSkillDirs(['codex', 'claude'], 'project')).toEqual([
    '.agents/skills',
    '.claude/skills',
  ])

  expect(coverSkillDirs(['claude', 'opencode'], 'project')).toEqual([
    '.claude/skills',
  ])

  expect(coverSkillDirs(['opencode', 'amp'], 'user')).toEqual([
    '.agents/skills',
  ])

  expect(coverSkillDirs(['antigravity', 'gemini'], 'user')).toEqual([
    '.agents/skills',
    '.gemini/config/skills',
  ])

  expect(coverSkillDirs([], 'user')).toEqual([])
})

homeTest(
  'hosts JSON reports all registry entries using the given home and PATH',
  () => {
    const home = homeDirectory('atlas-hosts-')
    const bin = join(home, 'bin')
    mkdirSync(bin)
    addHostBinary(bin, 'opencode')
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.gemini')) // This alone detects neither Gemini CLI nor Antigravity.
    const cli = join(import.meta.dir, '../../src/main.ts')

    const list = (scope: string) =>
      Bun.spawnSync(
        [
          process.execPath,
          cli,
          'hosts',
          '--scope',
          scope,
          '--home',
          home,
          '--json',
        ],
        {
          cwd: home,
          env: childEnvironment({ PATH: bin, CODEX_HOME: '' }),
        },
      )

    const user = list('user')
    expect(user.exitCode).toBe(0)
    expect(user.stderr.toString()).toBe('')
    const items = JSON.parse(user.stdout.toString())

    expect(items.map(({ id }: { id: string }) => id)).toEqual([
      'codex',
      'claude',
      'opencode',
      'antigravity',
      'gemini',
      'cursor',
      'copilot',
      'zed',
      'junie',
      'devin',
      'amp',
      'kiro',
      'goose',
      'factory',
      'cline',
      'muse',
    ])

    expect(
      items.filter(({ detected }: { detected: boolean }) => detected),
    ).toEqual([
      expect.objectContaining({
        id: 'claude',
        instructionFile: join(home, '.claude', 'CLAUDE.md'),
        skillDirectory: '.claude/skills',
      }),
      expect.objectContaining({
        id: 'opencode',
        instructionFile: join(home, '.config', 'opencode', 'AGENTS.md'),
        skillDirectory: '.claude/skills',
      }),
    ])

    expect(items).toContainEqual(
      expect.objectContaining({
        id: 'cursor',
        detected: false,
        instructionFile: null,
        skillDirectory: null,
        checked: '2026-11-25',
        notes: expect.any(String),
        docs: expect.arrayContaining([expect.stringMatching(/^https:\/\//)]),
      }),
    )

    const project = list('project')
    expect(project.exitCode).toBe(0)

    expect(JSON.parse(project.stdout.toString())).toContainEqual(
      expect.objectContaining({
        id: 'kiro',
        detected: false,
        instructionFile: 'AGENTS.md',
        skillDirectory: '.kiro/skills',
      }),
    )
  },
)

homeTest(
  'detects Antigravity CLI and the supported Devin Desktop installation paths',
  () => {
    const home = homeDirectory('atlas-host-detection-')
    const bin = join(home, 'bin')
    const cli = join(import.meta.dir, '../../src/main.ts')

    const detect = () => {
      const result = Bun.spawnSync(
        [
          process.execPath,
          cli,
          'hosts',
          '--scope',
          'user',
          '--home',
          home,
          '--json',
        ],
        {
          cwd: home,
          env: childEnvironment({
            PATH: bin,
            CODEX_HOME: '',
            COPILOT_HOME: '',
          }),
        },
      )

      expect(result.exitCode).toBe(0)

      return JSON.parse(result.stdout.toString())
        .filter((item: { detected: boolean }) => item.detected)
        .map((item: { id: string }) => item.id)
    }

    mkdirSync(bin)
    mkdirSync(join(home, '.gemini/antigravity-cli'), { recursive: true })
    expect(detect()).toEqual(['antigravity'])

    for (const executable of ['devin-desktop', 'windsurf']) {
      const path = addHostBinary(bin, executable)
      expect(detect()).toEqual(['antigravity', 'devin'])
      rmSync(path)
    }

    mkdirSync(join(home, '.codeium/windsurf'), { recursive: true })
    expect(detect()).toEqual(['antigravity', 'devin'])
  },
)

homeTest(
  'user hosts list the profile hosts that installs target and project hosts list AGENTS.md for Gemini',
  () => {
    const home = homeDirectory('atlas-pinned-hosts-')
    const cli = join(import.meta.dir, '../../src/main.ts')
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.atlas'))

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({ schema: 2, hosts: ['codex', 'kiro'], packs: {} }),
    )

    mkdirSync(join(home, 'review-check'))

    writeFileSync(
      join(home, 'review-check/SKILL.md'),
      '---\nname: review-check\ndescription: Review.\n---\n\nReview.\n',
    )

    const atlas = (...args: string[]) =>
      Bun.spawnSync([process.execPath, cli, ...args], {
        cwd: home,
        env: childEnvironment({ PATH: '', CODEX_HOME: '', COPILOT_HOME: '' }),
      })

    const listed = atlas('hosts', '--scope', 'user', '--home', home, '--json')
    expect(listed.exitCode).toBe(0)
    const items = JSON.parse(listed.stdout.toString())

    const pick = (id: string) =>
      items.find((item: { id: string }) => item.id === id)

    expect(pick('codex')).toMatchObject({
      detected: false,
      selected: true,
      skillDirectory: '.agents/skills',
    })

    expect(pick('kiro')).toMatchObject({
      detected: false,
      selected: true,
      skillDirectory: '.kiro/skills',
    })

    expect(pick('claude')).toMatchObject({
      detected: true,
      selected: false,
      skillDirectory: null,
    })

    const preview = atlas(
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--dry-run',
    )

    expect(preview.exitCode).toBe(0)

    const planned = items
      .filter((item: { skillDirectory: string | null }) => item.skillDirectory)
      .map(({ skillDirectory }: { skillDirectory: string }) => skillDirectory)

    const lines = preview.stdout.toString().trim().split('\n')
    expect(planned).toEqual(['.agents/skills', '.kiro/skills'])
    expect(lines).toHaveLength(planned.length)

    for (const [index, dir] of planned.entries())
      expect(lines[index]).toEndWith(`/${dir}/review-check`)

    const text = atlas('hosts', '--scope', 'user', '--home', home)

    expect(text.stdout.toString()).toContain(
      'codex (Codex, not detected, selected by the profile)',
    )

    expect(text.stdout.toString()).toContain(
      'claude (Claude Code, detected, not selected by the profile)',
    )

    const project = atlas('hosts', '--json')

    expect(JSON.parse(project.stdout.toString())).toContainEqual(
      expect.objectContaining({ id: 'gemini', instructionFile: 'AGENTS.md' }),
    )
  },
)

homeTest(
  'user hosts still lists hosts and warns when the profile hosts are invalid',
  () => {
    const home = homeDirectory('atlas-invalid-hosts-')
    const cli = join(import.meta.dir, '../../src/main.ts')
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.atlas'))

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({ schema: 2, hosts: ['not-a-host'], packs: {} }),
    )

    const listed = Bun.spawnSync(
      [
        process.execPath,
        cli,
        'hosts',
        '--scope',
        'user',
        '--home',
        home,
        '--json',
      ],
      {
        cwd: home,
        env: childEnvironment({ PATH: '', CODEX_HOME: '', COPILOT_HOME: '' }),
      },
    )

    expect(listed.exitCode).toBe(0)

    expect(listed.stderr.toString()).toContain(
      "Run atlas hosts for the supported IDs. Listing detected hosts instead of the profile's hosts.",
    )

    const items = JSON.parse(listed.stdout.toString())
    expect(items.map(({ id }: { id: string }) => id)).toEqual(allHosts)

    expect(
      items.find(({ id }: { id: string }) => id === 'claude'),
    ).toMatchObject({
      detected: true,
      selected: true,
    })
  },
)
