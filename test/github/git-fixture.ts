import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach } from 'bun:test'
import { withGithubSession } from '../../src/github/index.ts'
import { type GitRemote } from '../../src/github/git-transport.ts'
import {
  runGithubGit,
  type GithubGitCommand,
} from '../../src/github/git-command.ts'
import { githubSupport } from '../support/index.ts'

const { source, clearTokens, restoreTokens } = githubSupport
export const fixtureGit = Bun.which('git')
export const note = Buffer.from('# Review rules\n')
export const markdown = 'review/rules.md'
export const catalog = { ...source, path: 'packs' }

export function gitFixtures() {
  let fixture: string
  let savedEnv: NodeJS.ProcessEnv
  let repository: string
  let temp: string
  let bin: string

  beforeEach(() => {
    savedEnv = { ...process.env }
    clearTokens()
    fixture = mkdtempSync(join(tmpdir(), 'atlas-git-test-'))
    repository = join(fixture, 'repo')
    temp = join(fixture, 'temp')
    mkdirSync(repository)
    mkdirSync(temp)
    bin = join(fixture, '.local', 'bin')
    mkdirSync(bin, { recursive: true })

    if (fixtureGit) {
      // Git for Windows locates its bundled sh and helpers relative to its installation.
      if (process.platform !== 'win32') {
        writeFileSync(
          join(bin, 'git'),
          `#!/bin/sh\nexec '${fixtureGit}' "$@"\n`,
          { mode: 0o755 },
        )
      }
    }

    Object.assign(process.env, {
      HOME: fixture,
      USERPROFILE: fixture,
      XDG_CONFIG_HOME: fixture,
      GH_CONFIG_DIR: fixture,
      PATH: bin,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(fixture, 'gitconfig'),
      TMPDIR: temp,
      TEMP: temp,
      TMP: temp,
    })
  })

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key]
    }

    Object.assign(process.env, savedEnv)
    restoreTokens()
    rmSync(fixture, { recursive: true, force: true })
  })

  function git(...args: string[]): string {
    return execFileSync(fixtureGit ?? 'git', args, {
      cwd: repository,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .toString()
      .trim()
  }

  function createRepository(): string {
    git('init', '-b', 'main')
    git('config', 'user.name', 'Atlas test')
    git('config', 'user.email', 'atlas@example.test')
    mkdirSync(join(repository, 'packs', 'review'), { recursive: true })
    writeFileSync(join(repository, 'packs', markdown), note)
    git('add', '-A')
    const blob = git('hash-object', join('packs', markdown))

    git(
      'update-index',
      '--add',
      '--cacheinfo',
      `120000,${blob},packs/review/link.md`,
    )

    git('commit', '-m', 'Catalog')
    git('tag', '-a', 'v1', '-m', 'Release')
    git('tag', 'main')

    return git('rev-parse', 'HEAD')
  }

  const localCommand: GithubGitCommand = async (options) => {
    const path = process.env.PATH

    if (process.platform === 'win32' && fixtureGit)
      process.env.PATH = dirname(fixtureGit)

    try {
      return await runGithubGit({ ...options, allowedProtocol: 'file' })
    } finally {
      process.env.PATH = path
    }
  }

  function githubFixture<T>(
    run: () => Promise<T>,
    remote: GitRemote,
  ): Promise<T> {
    return withGithubSession(run, {
      useLocalTools: true,
      remote,
      command: localCommand,
    })
  }

  function remote(): string {
    return pathToFileURL(repository).href
  }

  return {
    git,
    createRepository,
    githubFixture,
    remote,
    get fixture() {
      return fixture
    },
    get repository() {
      return repository
    },
    get bin() {
      return bin
    },
    get temp() {
      return temp
    },
  }
}
