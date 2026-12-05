import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { resolveGithubCommit } from '../../src/github/index.ts'
import { runGithubGit } from '../../src/github/git-command.ts'
import { acceptsGitRemote } from '../../src/github/git-remote.ts'
import { GithubGit } from '../../src/github/git-transport.ts'
import { parseGitTree } from '../../src/github/git-tree.ts'
import { gitBlobId } from '../../src/github/repository.ts'
import { parseSource } from '../../src/github/source.ts'
import { githubSupport } from '../support/index.ts'
import { gitFixtures, catalog, note, fixtureGit } from './git-fixture.ts'

const { github } = githubSupport
const fixtures = gitFixtures()
const { git, createRepository, githubFixture, remote } = fixtures

test('ignores insteadOf configuration in the checkout above TMPDIR', async () => {
  const sha = createRepository()
  const parentTemp = join(fixtures.repository, 'nested-temp')
  mkdirSync(parentTemp)

  Object.assign(process.env, {
    TMPDIR: parentTemp,
    TEMP: parentTemp,
    TMP: parentTemp,
  })

  git('config', 'url.https://elsewhere.invalid/.insteadOf', remote())
  const { fetcher } = github({})

  const ref = await githubFixture(
    () => resolveGithubCommit({ ...catalog, ref: 'refs/heads/main' }, fetcher),
    remote,
  )

  expect(ref).toBe(sha)
  expect(readdirSync(parentTemp)).toEqual([])
})

test.skipIf(process.platform === 'win32')(
  'uses core.sshCommand with unattended SSH options and accepts a same-repository rewrite',
  async () => {
    const sha = createRepository()
    const marker = join(fixtures.fixture, 'ssh-args')
    const ssh = join(fixtures.bin, 'site-ssh')

    writeFileSync(
      ssh,
      `#!/bin/sh\nprintf '%s\n' "$@" > '${marker}'\nexec '${fixtureGit}' upload-pack '${fixtures.repository}'\n`,
      { mode: 0o755 },
    )

    git('config', '--global', 'core.sshCommand', `'${ssh}'`)

    git(
      'config',
      '--global',
      'url.ssh://git@ssh.github.com:443/.insteadOf',
      'git@github.com:',
    )

    const client = new GithubGit({
      remote: (label) => `git@github.com:${label}.git`,
      command: (options) =>
        options.protocol === 'https'
          ? Promise.resolve({ kind: 'failed' })
          : runGithubGit(options),
    })

    try {
      const refs = await client.refs(parseSource(catalog), ['refs/heads/main'])
      expect(refs.get('refs/heads/main')).toBe(sha)
      const args = await Bun.file(marker).text()
      expect(args).toContain('-oBatchMode=yes')
      expect(args).toContain('-oStrictHostKeyChecking=yes')
      expect(args).toContain('git@ssh.github.com')
    } finally {
      await client.close()
    }
  },
)

test('rejects rewritten repos, hosts and protocol changes', () => {
  const requested = 'git@github.com:mivern/handbook.git'

  const accepted = (effective: string) =>
    acceptsGitRemote(requested, effective, 'mivern/handbook', 'ssh')

  expect(accepted('ssh://git@GITHUB.COM/mivern/handbook.git')).toBe(true)

  expect(accepted('ssh://git@SSH.GITHUB.COM:443/mivern/handbook.git')).toBe(
    true,
  )

  expect(
    acceptsGitRemote(
      'https://github.com/mivern/handbook.git',
      'https://GITHUB.COM/mivern/handbook.git',
      'mivern/handbook',
      'https',
    ),
  ).toBe(true)

  expect(accepted('ssh://git@github.com/mivern/handbook.git')).toBe(true)

  expect(accepted('ssh://git@ssh.github.com:443/mivern/handbook.git')).toBe(
    true,
  )

  expect(accepted('ssh://git@ssh.github.com/mivern/handbook.git')).toBe(false)
  expect(accepted('ssh://git@mirror.invalid/mivern/handbook.git')).toBe(false)
  expect(accepted('ssh://git@github.com/mivern/other.git')).toBe(false)
  expect(accepted('https://github.com/mivern/handbook.git')).toBe(false)
})

test('skips an undecodable tree path without losing an adjacent valid file', () => {
  const metadata = Buffer.from(
    `100644 blob ${gitBlobId(note)} ${note.length}\t`,
  )

  const rows = Buffer.concat([
    metadata,
    Buffer.from([255, 0]),
    metadata,
    Buffer.from('notes.md\0'),
  ])

  const entries = parseGitTree(
    rows,
    () => new Error('invalid tree'),
    () => new Error('too large'),
  )

  expect([...entries.keys()]).toEqual(['notes.md'])
})

test.skipIf(process.platform === 'win32').each([
  { name: 'plink', setting: 'GIT_SSH', variant: undefined, batch: true },
  {
    name: 'TortoisePlink.EXE',
    setting: 'core.sshCommand',
    variant: undefined,
    batch: true,
  },
  {
    name: 'custom-ssh',
    setting: 'core.sshCommand',
    variant: 'plink',
    batch: true,
  },
  {
    name: 'custom-ssh',
    setting: 'core.sshCommand',
    variant: 'tortoiseplink',
    batch: true,
  },
  {
    name: 'custom-ssh',
    setting: 'core.sshCommand',
    variant: 'putty',
    batch: true,
  },
  { name: 'plink', setting: 'GIT_SSH', variant: 'ssh', batch: false },
])(
  'chooses SSH options for $name from $setting with variant $variant',
  async ({ name, setting, variant, batch }) => {
    const sha = createRepository()
    const folder = join(fixtures.bin, 'SSH tools')
    mkdirSync(folder)
    const executable = join(folder, name)
    const marker = join(fixtures.fixture, 'plink-args')

    writeFileSync(
      executable,
      `#!/bin/sh\nprintf '%s\n' "$@" > '${marker}'\nexec '${fixtureGit}' upload-pack '${fixtures.repository}'\n`,
      { mode: 0o755 },
    )

    delete process.env.GIT_SSH_COMMAND
    delete process.env.GIT_SSH

    if (variant === undefined) delete process.env.GIT_SSH_VARIANT
    else process.env.GIT_SSH_VARIANT = variant

    if (setting === 'GIT_SSH') process.env.GIT_SSH = executable
    else git('config', '--global', setting, `"${executable}"`)

    const result = await runGithubGit({
      cwd: fixtures.temp,
      protocol: 'ssh',
      args: [
        'ls-remote',
        '--',
        'git@github.com:mivern/handbook.git',
        'refs/heads/main',
      ],
    })

    expect(result).toEqual({
      kind: 'ok',
      stdout: Buffer.from(`${sha}\trefs/heads/main\n`),
    })

    const args = (await Bun.file(marker).text()).split('\n')
    expect(args.includes('-batch')).toBe(batch)
    expect(args.includes('-oBatchMode=yes')).toBe(!batch)
    expect(args.includes('-oStrictHostKeyChecking=yes')).toBe(!batch)
  },
)
