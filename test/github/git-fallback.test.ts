import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout } from 'node:timers/promises'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  listGithubEntries,
  readGithubFile,
  resolveGithubCommit,
  withGithubCatalogFiles,
  withGithubSession,
} from '../../src/github/index.ts'
import { runGitCommand } from '../../src/git/index.ts'
import { gitBlobId } from '../../src/github/repository.ts'
import { githubSupport } from '../support/index.ts'

const { github, repoRoute, source, clearTokens, restoreTokens } = githubSupport
let fixture: string
let savedEnv: NodeJS.ProcessEnv
let repository: string
let temp: string

beforeEach(() => {
  savedEnv = { ...process.env }
  clearTokens()
  fixture = mkdtempSync(join(tmpdir(), 'atlas-git-test-'))
  repository = join(fixture, 'repo')
  temp = join(fixture, 'temp')
  mkdirSync(repository)
  mkdirSync(temp)

  Object.assign(process.env, {
    HOME: fixture,
    USERPROFILE: fixture,
    XDG_CONFIG_HOME: fixture,
    GH_CONFIG_DIR: fixture,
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
  return execFileSync('git', args, {
    cwd: repository,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim()
}

const note = Buffer.from('# Review rules\n')
const markdown = 'review/rules.md'
const catalog = { ...source, path: 'packs' }

function createRepository(): string {
  git('init', '-b', 'main')
  git('config', 'user.name', 'Atlas test')
  git('config', 'user.email', 'atlas@example.test')
  mkdirSync(join(repository, 'packs', 'review'), { recursive: true })
  writeFileSync(join(repository, 'packs', markdown), note)
  git('add', '-A')
  git('commit', '-m', 'Catalog')
  git('tag', '-a', 'v1', '-m', 'Release')
  git('tag', 'main')

  return git('rev-parse', 'HEAD')
}

function remote(): string {
  return pathToFileURL(repository).href
}

test('uses SSH after HTTPS fails and matches REST refs, catalog entries and skill resource bytes', async () => {
  const sha = createRepository()
  const blob = gitBlobId(note)
  const gitTree = git('rev-parse', 'HEAD:packs')

  const archive = new Bun.Archive(
    { [`snapshot/packs/${markdown}`]: note },
    { compress: 'gzip' },
  )

  const publicFixtures = github({
    [`${repoRoute}/git/ref/tags/v1`]: {
      ref: 'refs/tags/v1',
      object: { sha: blob, type: 'tag' },
    },
    [`${repoRoute}/git/tags/${blob}`]: {
      sha: blob,
      object: { type: 'commit', sha },
    },
    [`${repoRoute}/git/trees/${sha}?recursive=1`]: {
      truncated: false,
      tree: [
        { path: 'packs', sha: gitTree, type: 'tree', mode: '040000' },
        {
          path: `packs/${markdown}`,
          sha: blob,
          type: 'blob',
          mode: '100644',
          size: note.length,
        },
      ],
    },
    [`${repoRoute}/tarball/${sha}`]: async () =>
      new Response(await archive.blob()),
    [`${repoRoute}/contents/packs/review?ref=${sha}`]: [
      { name: 'rules.md', path: `packs/${markdown}`, type: 'file' },
    ],
    [`${repoRoute}/contents/packs/${markdown}?ref=${sha}`]: {
      sha: blob,
      type: 'file',
      path: `packs/${markdown}`,
      size: note.length,
      encoding: 'base64',
      content: note.toString('base64'),
    },
  })

  const denied = github({
    [`${repoRoute}/git/ref/tags/v1`]: () => new Response(null, { status: 401 }),
  })

  const read = async (fetcher: typeof fetch) => {
    const commit = await resolveGithubCommit(
      { ...catalog, ref: 'refs/tags/v1' },
      fetcher,
    )

    const listing = await withGithubCatalogFiles(
      { ...catalog, ref: commit },
      async ({ files, read }) => {
        const readText = await read()

        return {
          entries: [...files].map(([path, { sha, size }]) => ({
            path,
            sha,
            size,
          })),
          text: await readText(markdown),
        }
      },
      undefined,
      fetcher,
    )

    return {
      commit,
      listing,
      entries: await listGithubEntries(catalog, commit, 'review', fetcher),
      bytes: await readGithubFile(catalog, commit, markdown, fetcher),
    }
  }

  const expected = await read(publicFixtures.fetcher)
  const protocols: string[] = []

  const actual = await withGithubSession(
    () => read(denied.fetcher),
    (_label, protocol) => {
      protocols.push(protocol)

      return protocol === 'https'
        ? pathToFileURL(join(fixture, 'missing')).href
        : remote()
    },
  )

  expect(actual).toEqual(expected)
  expect(protocols).toEqual(['https', 'ssh', 'https', 'ssh'])
  expect(denied.calls.length).toBe(1)
  expect(readdirSync(temp)).toEqual([])
})

test('checks anonymous 404, ambiguous refs, exact commits and invalid Git objects', async () => {
  const sha = createRepository()
  const tree = git('rev-parse', 'HEAD^{tree}')
  git('tag', 'tree', tree)
  const { fetcher } = github({})

  await withGithubSession(async () => {
    await expect(resolveGithubCommit(catalog, fetcher)).rejects.toThrow(
      'names both a branch and a tag',
    )

    expect(
      await resolveGithubCommit(
        { ...catalog, ref: 'refs/heads/main' },
        fetcher,
      ),
    ).toBe(sha)

    expect(await resolveGithubCommit({ ...catalog, ref: sha }, fetcher)).toBe(
      sha,
    )

    await expect(
      resolveGithubCommit({ ...catalog, ref: 'refs/tags/tree' }, fetcher),
    ).rejects.toThrow('does not point to a commit')
  }, remote)

  expect(readdirSync(temp)).toEqual([])
})

test('reports both Git attempts and keeps raw output out of the error', async () => {
  const { fetcher } = github({})

  const error = await withGithubSession(
    () => resolveGithubCommit(catalog, fetcher),
    () => pathToFileURL(join(fixture, 'private-fixture-value')).href,
  ).catch((failure: Error) => failure.message)

  expect(error).toContain('git over HTTPS failed; git over SSH failed')
  expect(error).not.toContain('private-fixture-value')
  expect(readdirSync(temp)).toEqual([])
})

test('bounds the on-disk pack and expanded catalog before reading a blob', async () => {
  createRepository()
  const { fetcher } = github({})
  const size = 65 * 1024 * 1024
  writeFileSync(join(repository, 'outside-catalog.bin'), randomBytes(size))
  git('add', '-A')
  git('commit', '-m', 'Oversized pack')
  const packed = git('rev-parse', 'HEAD')

  await expect(
    withGithubSession(
      () => readGithubFile(catalog, packed, markdown, fetcher),
      remote,
    ),
  ).rejects.toThrow('The GitHub response exceeds 64 MiB')

  git('rm', 'outside-catalog.bin')
  writeFileSync(join(repository, 'packs', 'expanded.bin'), Buffer.alloc(size))
  git('add', '-A')
  git('commit', '-m', 'Oversized catalog')
  const expanded = git('rev-parse', 'HEAD')

  await expect(
    withGithubSession(
      () => readGithubFile(catalog, expanded, markdown, fetcher),
      remote,
    ),
  ).rejects.toThrow('The GitHub response exceeds 64 MiB')

  expect(readdirSync(temp)).toEqual([])
}, 20_000)

test.skipIf(process.platform === 'win32')(
  'uses the GitHub.com gh token after variables and never falls back on token rejection',
  async () => {
    const marker = join(fixture, 'gh-invoked')
    const bin = join(fixture, 'bin')
    mkdirSync(bin)

    writeFileSync(
      join(bin, 'gh'),
      [
        '#!/bin/sh',
        '[ "$*" = "auth token --hostname github.com" ] || exit 1',
        '[ "$GH_PROMPT_DISABLED" = "1" ] || exit 1',
        'if read -r input; then exit 1; fi',
        'printf "%s\\n" "gh-invoked" > "$ATLAS_GH_TEST_MARKER"',
        'printf "%s\\n" "fixture-gh-token"',
      ].join('\n'),
      { mode: 0o755 },
    )

    process.env.PATH = bin + delimiter + (process.env.PATH ?? '')
    process.env.ATLAS_GH_TEST_MARKER = marker
    process.env.GH_HOST = 'enterprise.example.test'
    const { fetcher, calls } = github({})

    const never = () => {
      throw new Error('Unexpected Git fallback')
    }

    process.env.GITHUB_TOKEN = 'from-environment'

    await expect(
      withGithubSession(() => resolveGithubCommit(catalog, fetcher), never),
    ).rejects.toThrow('token in GITHUB_TOKEN')

    expect(readdirSync(fixture)).not.toContain('gh-invoked')
    delete process.env.GITHUB_TOKEN

    await expect(
      withGithubSession(() => resolveGithubCommit(catalog, fetcher), never),
    ).rejects.toThrow('token from the gh login for github.com')

    expect(readdirSync(fixture)).toContain('gh-invoked')

    expect(calls.at(-1)?.headers.get('Authorization')).toBe(
      'Bearer fixture-gh-token',
    )
  },
)

test.skipIf(process.platform === 'win32')(
  'stops Git credential subprocesses at the deadline',
  async () => {
    const bin = join(fixture, 'bin')
    mkdirSync(bin)

    writeFileSync(
      join(bin, 'git'),
      [
        '#!/bin/sh',
        '( /bin/sleep 0.5; /usr/bin/touch child-survived ) &',
        'wait',
      ].join('\n'),
      { mode: 0o755 },
    )

    const result = await runGitCommand({
      name: 'git',
      cwd: fixture,
      args: [],
      env: { ...process.env, PATH: bin },
      signal: AbortSignal.timeout(150),
      maxBuffer: 1024,
    })

    expect(result).toEqual({ kind: 'timeout' })
    await setTimeout(550)
    expect(readdirSync(fixture)).not.toContain('child-survived')
  },
)
