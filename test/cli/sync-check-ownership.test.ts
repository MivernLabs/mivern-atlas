import { join } from 'node:path'
import {
  realpathSync,
  symlinkSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'
import { type Change, checkThenApply, put } from '../support/sync-check.ts'

const { homeTest, test } = homesSupport
const { fixture, homeFixture, localSkill, run, success } = skillsSupport

homeTest(
  'sync --diff-text shows only owned guidance, Codex settings and ignore entries',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const flags = ['--scope', 'user', '--home', home]
    const secret = 'SUPER_SECRET_TOKEN'
    const privateProse = 'My private prose.'
    const privateIgnore = '/custom-private-pattern'
    const config = `bearer_token = "${secret}"\n`

    put(
      home,
      '.atlas/atlas.json',
      '{"schema":2,"packs":{},"hosts":["codex","claude","gemini"]}\n',
    )

    mkdirSync(join(home, 'host-storage'))
    symlinkSync(join(home, 'host-storage'), join(home, '.codex'), 'dir')
    put(home, 'host-storage/config.toml', config)

    for (const file of [
      'host-storage/AGENTS.md',
      '.claude/CLAUDE.md',
      '.gemini/GEMINI.md',
    ])
      put(home, file, privateProse + '\n')

    success(cwd, 'init', ...flags)
    put(home, 'host-storage/config.toml', config)
    put(home, '.atlas/.gitignore', privateIgnore)
    put(home, '.atlas/rules/personal.md', 'An approved Atlas rule.\n')
    // Gemini has a fixed managed import, so give sync a fresh insertion.
    put(home, '.gemini/GEMINI.md', privateProse + '\n')

    for (const args of [[], ['--json']]) {
      const preview = success(
        cwd,
        'sync',
        '--diff',
        '--diff-text',
        ...args,
        ...flags,
      )

      const printed = preview.stdout + preview.stderr

      expect(printed).not.toContain(secret)
      expect(printed).not.toContain(privateProse)
      expect(printed).not.toContain(privateIgnore)
      expect(printed).toContain('+project_doc_max_bytes = 65536')
      expect(printed).toContain('+/skill-cache/')
      expect(printed).toContain('<!-- atlas:begin')
      expect(printed).toContain('+An approved Atlas rule.')
      expect(printed).toContain('~/host-storage/config.toml')
    }

    const changes = checkThenApply(cwd, { root: realpathSync(home), flags })

    expect(changes).toContainEqual({
      path: '~/host-storage/config.toml',
      action: 'change',
    })

    expect(
      readFileSync(join(home, 'host-storage/config.toml'), 'utf8'),
    ).toContain(config)

    expect(readFileSync(join(home, '.atlas/.gitignore'), 'utf8')).toContain(
      privateIgnore,
    )
  },
)

homeTest('check and diff keep the notice for a missing user profile', () => {
  const cwd = fixture()
  const home = homeFixture()
  const flags = ['--scope', 'user', '--home', home]

  for (const mode of ['--check', '--diff']) {
    const preview = success(cwd, 'sync', mode, ...flags)
    expect(preview.stdout).toContain('No personal guidance profile.')
    expect(preview.stdout).toContain('atlas init --scope user')
    expect(preview.stdout).not.toContain('Sync is up to date.')
  }
})

test('check without a diff exits 3 while files are pending and 0 after sync', () => {
  const cwd = fixture()
  success(cwd, 'init')
  put(cwd, '.atlas/rules/check.md', 'A rule that changes guidance.\n')

  const pending = run(cwd, 'sync', '--check')
  expect(pending.code).toBe(3)
  expect(pending.stdout).toContain('Sync would change 1 file.')
  expect(pending.stdout).not.toContain('A rule that changes guidance.')

  success(cwd, 'sync')

  expect(success(cwd, 'sync', '--check').stdout).toContain(
    'Sync is up to date.',
  )
})

test('text diffs list binary and invalid UTF-8 skill files without a patch', () => {
  const cwd = fixture()
  localSkill(cwd)
  put(cwd, 'review-check/data.bin', Uint8Array.from([0, 66, 73, 78]))
  put(cwd, 'review-check/invalid.txt', Uint8Array.from([0xff, 84, 69, 88, 84]))
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  rmSync(join(cwd, '.agents/skills/review-check'), { recursive: true })

  const { stdout } = success(cwd, 'sync', '--diff', '--diff-text', '--json')
  const { changes }: { changes: Change[] } = JSON.parse(stdout)

  for (const file of ['data.bin', 'invalid.txt'])
    expect(changes).toContainEqual({
      path: `.agents/skills/review-check/${file}`,
      action: 'create',
    })

  expect(
    changes.find(({ path }) => path.endsWith('/SKILL.md'))?.diff,
  ).toContain('+Review the diff.')

  checkThenApply(cwd)
})

test('check sorts displayed paths when home is spelled through a later symlink', () => {
  const cwd = fixture()
  const root = homeFixture()
  const alias = join(root, 'zz-home-alias')
  symlinkSync(root, alias, 'dir')

  const flags = ['--scope', 'user', '--home', alias]
  put(root, '.atlas/atlas.json', '{"schema":2,"packs":{},"hosts":["codex"]}\n')
  success(cwd, 'init', ...flags)
  rmSync(join(root, '.atlas/.gitignore'))
  rmSync(join(root, '.codex/config.toml'))

  expect(checkThenApply(cwd, { root, flags })).toEqual([
    { path: '~/.atlas/.gitignore', action: 'create' },
    { path: '~/.codex/config.toml', action: 'create' },
  ])
})
