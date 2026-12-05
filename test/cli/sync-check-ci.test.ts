import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { cli, fixture, homeFixture, localSkill, run, success } = skillsSupport

test.skipIf(process.platform === 'win32')(
  'the Ubuntu CI guide prepares machine-local files before checking a fresh skill checkout',
  () => {
    const root = fixture()
    const checkout = fixture()
    const home = homeFixture()

    const env = childEnvironment({
      HOME: home,
      USERPROFILE: home,
      GIT_CONFIG_NOSYSTEM: '1',
      NO_COLOR: '1',
      CI: '1',
    })

    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, env, stdio: 'pipe' })

    localSkill(root)
    success(root, 'init')
    success(root, 'skill', 'add', './review-check', '--host', 'codex')
    git('init', '--quiet')
    git('add', '--all')

    git(
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--quiet',
      '-m',
      'Commit Atlas project',
    )

    git('clone', '--quiet', '--', root, checkout)

    const before = run(checkout, 'sync', '--check', '--diff')
    expect(before.code).toBe(3)
    expect(before.stdout).toContain('.atlas/skill-cache/')
    expect(before.stdout).toContain('.atlas/skill-installs.json')

    const guide = readFileSync(
      new URL('../../docs/guides/ci.md', import.meta.url),
      'utf8',
    )

    const commands =
      /^- name: Prepare and check Atlas\r?\n  run: \|\r?\n((?:    [^\r\n]+\r?\n)+)/m.exec(
        guide,
      )?.[1]

    if (!commands)
      throw new Error('The CI guide is missing the prepare and check step.')

    const shell = Bun.spawnSync(
      [
        '/bin/bash',
        '-e',
        '-o',
        'pipefail',
        '-c',
        'atlas() { "$ATLAS_BUN" "$ATLAS_CLI" "$@"; }\n' +
          commands.replaceAll('\r\n', '\n'),
      ],
      {
        cwd: checkout,
        env: { ...env, ATLAS_BUN: process.execPath, ATLAS_CLI: cli },
      },
    )

    expect(shell.stderr.toString()).not.toContain('error')
    expect(shell.exitCode).toBe(0)
    expect(shell.stdout.toString()).toContain('Sync is up to date.')
  },
)
