import { beforeEach, afterEach, test, expect } from 'bun:test'
import {
  saved,
  github,
  repoRoute,
  commit,
  source,
  other,
} from '../support/github.ts'
import {
  resolveGithubCommit,
  readGithubText,
  listGithubDirectory,
} from '../../src/github/index.ts'

const tagObject = 'c'.repeat(40)

beforeEach(() => {
  delete process.env.GH_TOKEN
  delete process.env.GITHUB_TOKEN
})

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

test('resolves a branch from owner/repo and canonical URL forms through the GitHub API', async () => {
  for (const repo of [
    'mivern/handbook',
    'https://github.com/mivern/handbook',
    'https://github.com/mivern/handbook.git',
    'https://github.com/mivern/handbook/',
  ]) {
    const nested = github({
      [`${repoRoute}/git/ref/heads/feature/new`]: {
        ref: 'refs/heads/feature/new',
        object: { type: 'commit', sha: commit },
      },
    })
    expect(
      await resolveGithubCommit({ repo, ref: 'feature/new' }, nested.fetcher),
    ).toBe(commit)
    expect(nested.calls.map((call) => call.url).sort()).toEqual([
      `${repoRoute}/git/ref/heads/feature/new`,
      `${repoRoute}/git/ref/tags/feature/new`,
    ])
    for (const call of nested.calls) {
      expect(call.redirect).toBe('manual')
      expect(call.signal).toBe(true)
      expect(call.headers.get('accept')).toBe('application/vnd.github+json')
      expect(call.headers.get('user-agent')).toBe('mivern-atlas')
      expect(call.headers.has('authorization')).toBe(false)
    }
  }
})

test('rejects unsafe or ambiguous repository, ref and path inputs before any request', async () => {
  const { fetcher, calls } = github({})
  const repos = [
    'https://github.com/mivern/handbook/tree/main/packs',
    'http://github.com/mivern/handbook',
    'https://user:secret-pw@github.com/mivern/handbook',
    'https://github.com.evil.test/mivern/handbook',
    'https://github.com:8443/mivern/handbook',
    'https://github.com/mivern/handbook?x=1',
    'https://github.com/mivern/handbook#x',
    'https://github.com/mivern/../handbook',
    'https://GitHub.com/mivern/handbook',
    'mivern/handbook/packs',
    '../handbook',
    'mivern/..',
    'mivern/.',
    '-mivern/handbook',
    'mivern/hand%2fbook',
    'git@github.com:mivern/handbook.git',
    ' mivern/handbook',
    '',
  ]
  for (const repo of repos) {
    const error = await resolveGithubCommit(
      { repo, ref: 'main' },
      fetcher,
    ).catch((caught: Error) => caught)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('Invalid GitHub repository')
    expect((error as Error).message).not.toContain('secret-pw')
  }
  const refs = [
    '',
    'main..x',
    'refs/heads/../x',
    '-x',
    'a b',
    'x.lock',
    'feature/.hidden',
    'x/',
    '/x',
    'a//b',
    'x.',
    'a@{1}',
    '@',
    'HEAD',
    'x~1',
    'x^',
    'x:y',
    'x?',
    'x*',
    'x[',
    'x\\y',
    'x\ny',
    'refs/pull/1/head',
    'refs/heads/',
    'a'.repeat(256),
  ]
  for (const ref of refs) {
    await expect(
      resolveGithubCommit({ ...source, ref }, fetcher),
    ).rejects.toThrow(/GitHub ref/)
  }
  for (const path of [
    '../x',
    'a//b',
    '/abs',
    'a/',
    'a\\b',
    './a',
    'a/../b',
    'a\0b',
  ]) {
    await expect(
      resolveGithubCommit({ ...source, path }, fetcher),
    ).rejects.toThrow('Invalid source path')
  }
  for (const path of ['', '..', 'a/../../b', '/etc/passwd', 'a/']) {
    await expect(readGithubText(source, commit, path, fetcher)).rejects.toThrow(
      'Invalid file path',
    )
  }
  for (const path of ['.', '..', 'a//b']) {
    await expect(
      listGithubDirectory(source, commit, path, fetcher),
    ).rejects.toThrow('Invalid directory path')
  }
  for (const sha of [
    'main',
    commit.slice(0, 7),
    commit.toUpperCase(),
    `${commit}0`,
  ]) {
    await expect(readGithubText(source, sha, 'a.md', fetcher)).rejects.toThrow(
      'full 40-character lowercase commit SHA',
    )
  }
  expect(calls).toEqual([])
})

test('refuses refs that name both a branch and a tag and resolves qualified refs', async () => {
  const both = github({
    [`${repoRoute}/git/ref/heads/v1`]: {
      ref: 'refs/heads/v1',
      object: { type: 'commit', sha: commit },
    },
    [`${repoRoute}/git/ref/tags/v1`]: {
      ref: 'refs/tags/v1',
      object: { type: 'commit', sha: other },
    },
  })
  await expect(
    resolveGithubCommit({ ...source, ref: 'v1' }, both.fetcher),
  ).rejects.toThrow('Use refs/heads/v1 or refs/tags/v1')
  expect(
    await resolveGithubCommit({ ...source, ref: 'refs/tags/v1' }, both.fetcher),
  ).toBe(other)
  expect(both.calls.at(-1)?.url).toBe(`${repoRoute}/git/ref/tags/v1`)
})

test('peels annotated tags to their commit', async () => {
  const { fetcher } = github({
    [`${repoRoute}/git/ref/tags/v1.0.0`]: {
      ref: 'refs/tags/v1.0.0',
      object: { type: 'tag', sha: tagObject },
    },
    [`${repoRoute}/git/tags/${tagObject}`]: {
      sha: tagObject,
      object: { type: 'commit', sha: commit },
    },
  })
  expect(await resolveGithubCommit({ ...source, ref: 'v1.0.0' }, fetcher)).toBe(
    commit,
  )

  const tree = github({
    [`${repoRoute}/git/ref/tags/v2`]: {
      ref: 'refs/tags/v2',
      object: { type: 'tree', sha: commit },
    },
  })
  await expect(
    resolveGithubCommit({ ...source, ref: 'v2' }, tree.fetcher),
  ).rejects.toThrow('does not point to a commit')
})

test('verifies a full commit SHA and validates ref responses', async () => {
  const { fetcher, calls } = github({
    [`${repoRoute}/git/commits/${commit}`]: { sha: commit },
  })
  expect(
    await resolveGithubCommit(
      { ...source, ref: commit.toUpperCase() },
      fetcher,
    ),
  ).toBe(commit)
  expect(calls.map((call) => call.url)).toEqual([
    `${repoRoute}/git/commits/${commit}`,
  ])

  const mismatch = github({
    [`${repoRoute}/git/commits/${commit}`]: { sha: other },
  })
  await expect(
    resolveGithubCommit({ ...source, ref: commit }, mismatch.fetcher),
  ).rejects.toThrow('unexpected response')

  const prefix = github({
    [`${repoRoute}/git/ref/heads/main`]: [
      { ref: 'refs/heads/main-old', object: { type: 'commit', sha: commit } },
    ],
  })
  await expect(resolveGithubCommit(source, prefix.fetcher)).rejects.toThrow(
    'unexpected response',
  )

  const badSha = github({
    [`${repoRoute}/git/ref/heads/main`]: {
      ref: 'refs/heads/main',
      object: { type: 'commit', sha: 'abc' },
    },
  })
  await expect(resolveGithubCommit(source, badSha.fetcher)).rejects.toThrow(
    'unexpected response',
  )
})

test('distinguishes a missing ref from a missing or private repository', async () => {
  const exists = github({ [repoRoute]: { full_name: 'mivern/handbook' } })
  await expect(resolveGithubCommit(source, exists.fetcher)).rejects.toThrow(
    'Cannot find a branch or tag "main" in mivern/handbook',
  )
  await expect(
    resolveGithubCommit({ ...source, ref: commit }, exists.fetcher),
  ).rejects.toThrow(`Cannot find commit ${commit}`)

  const missing = github({})
  await expect(resolveGithubCommit(source, missing.fetcher)).rejects.toThrow(
    'set GH_TOKEN or GITHUB_TOKEN',
  )
  process.env.GITHUB_TOKEN = 'ghp_private'
  const error = await resolveGithubCommit(source, missing.fetcher).catch(
    (caught: Error) => caught,
  )
  expect((error as Error).message).toContain(
    'Check that the token in GITHUB_TOKEN can read mivern/handbook',
  )
  expect((error as Error).message).not.toContain('ghp_private')
})
