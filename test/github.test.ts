import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  listGithubDirectory,
  readGithubText,
  resolveGithubCommit,
  type GithubSource,
} from '../src/github/index.ts'

type Call = {
  url: string
  headers: Headers
  redirect: RequestRedirect | undefined
  signal: boolean
}
type Handler = (url: string) => Response | Promise<Response>

const commit = 'a'.repeat(40)
const other = 'b'.repeat(40)
const tagObject = 'c'.repeat(40)
const repoRoute = 'https://api.github.com/repos/mivern/handbook'
const saved = {
  GH_TOKEN: process.env.GH_TOKEN,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
}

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

function json(value: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(value), { status: 200, ...init })
}

function github(routes: Record<string, Handler | unknown>) {
  const calls: Call[] = []
  const fetcher = (async (input: string, init: RequestInit = {}) => {
    calls.push({
      url: input,
      headers: new Headers(init.headers),
      redirect: init.redirect,
      signal: init.signal instanceof AbortSignal,
    })
    const route = routes[input]
    if (route === undefined) return new Response('{}', { status: 404 })
    return typeof route === 'function' ? (route as Handler)(input) : json(route)
  }) as unknown as typeof fetch
  return { fetcher, calls }
}

function blob(text: string, path: string) {
  const bytes = Buffer.from(text)
  const sha = createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')
  const content = bytes.toString('base64').replace(/(.{60})/g, '$1\n')
  return {
    type: 'file',
    name: path.split('/').at(-1),
    path,
    size: bytes.length,
    encoding: 'base64',
    content,
    sha,
  }
}

const source: GithubSource = { repo: 'mivern/handbook', ref: 'main' }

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

test('sends GH_TOKEN before GITHUB_TOKEN only to the GitHub API origin', async () => {
  process.env.GH_TOKEN = 'gh-token'
  process.env.GITHUB_TOKEN = 'github-token'
  const moved = 'https://api.github.com/repositories/42/git/ref/heads/main'
  const { fetcher, calls } = github({
    [`${repoRoute}/git/ref/heads/main`]: () =>
      new Response(null, { status: 301, headers: { location: moved } }),
    [moved]: {
      ref: 'refs/heads/main',
      object: { type: 'commit', sha: commit },
    },
  })
  expect(
    await resolveGithubCommit({ ...source, ref: 'refs/heads/main' }, fetcher),
  ).toBe(commit)
  expect(
    calls.map((call) => [call.url, call.headers.get('authorization')]),
  ).toEqual([
    [`${repoRoute}/git/ref/heads/main`, 'Bearer gh-token'],
    [moved, 'Bearer gh-token'],
  ])

  delete process.env.GH_TOKEN
  const foreign = github({
    [`${repoRoute}/git/ref/heads/main`]: () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.test/steal' },
      }),
  })
  const error = await resolveGithubCommit(
    { ...source, ref: 'refs/heads/main' },
    foreign.fetcher,
  ).catch((caught: Error) => caught)
  expect((error as Error).message).toContain('unexpected redirect')
  expect((error as Error).message).not.toContain('github-token')
  expect(foreign.calls.map((call) => call.url)).toEqual([
    `${repoRoute}/git/ref/heads/main`,
  ])
  expect(foreign.calls[0]?.headers.get('authorization')).toBe(
    'Bearer github-token',
  )

  const loop = github({
    [`${repoRoute}/git/ref/heads/main`]: (url: string) =>
      new Response(null, { status: 307, headers: { location: url } }),
  })
  await expect(
    resolveGithubCommit({ ...source, ref: 'refs/heads/main' }, loop.fetcher),
  ).rejects.toThrow('unexpected redirect')
  expect(loop.calls.length).toBe(4)

  process.env.GITHUB_TOKEN = 'bad\ntoken'
  const invalid = github({})
  const tokenError = await resolveGithubCommit(source, invalid.fetcher).catch(
    (caught: Error) => caught,
  )
  expect((tokenError as Error).message).toBe(
    'GITHUB_TOKEN contains whitespace or non-printable characters. Set it to a GitHub token or unset it.',
  )
  expect(invalid.calls).toEqual([])
})

test('reports HTTP, rate limit, timeout and network failures actionably', async () => {
  const qualified = { ...source, ref: 'refs/heads/main' }
  const route = `${repoRoute}/git/ref/heads/main`
  process.env.GH_TOKEN = 'secret-value'
  const cases: [Handler, string][] = [
    [
      () => new Response('{}', { status: 401 }),
      'GitHub rejected the token in GH_TOKEN',
    ],
    [
      () =>
        new Response('{}', {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1800000000',
          },
        }),
      'rate limit was reached. It resets at 2027-01-15T08:00:00.000Z',
    ],
    [
      () =>
        new Response('{}', { status: 429, headers: { 'retry-after': '60' } }),
      'rate limit was reached',
    ],
    [
      () => new Response('{}', { status: 403 }),
      'Check that the token in GH_TOKEN has read access',
    ],
    [
      () => new Response('{}', { status: 502 }),
      'GitHub returned HTTP 502. Try again later.',
    ],
    [() => new Response('not json'), 'not valid JSON'],
    [
      () =>
        new Response('x'.repeat(10), {
          headers: { 'content-length': String(5 * 1024 * 1024) },
        }),
      'exceeds 4 MiB',
    ],
    [
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(1024 * 1024))
            },
          }),
        ),
      'exceeds 4 MiB',
    ],
    [
      () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
      'did not respond within 20 seconds',
    ],
    [
      () => {
        throw new TypeError('fetch failed: secret-value')
      },
      'Cannot reach api.github.com',
    ],
  ]
  for (const [handler, message] of cases) {
    const { fetcher } = github({ [route]: handler })
    const error = await resolveGithubCommit(qualified, fetcher).catch(
      (caught: Error) => caught,
    )
    expect((error as Error).message).toContain(message)
    expect((error as Error).message).toContain(
      'Could not resolve ref "main" in mivern/handbook',
    )
    expect((error as Error).message).not.toContain('secret-value')
  }
  delete process.env.GH_TOKEN
  const { fetcher } = github({
    [route]: () =>
      new Response('{}', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      }),
  })
  await expect(resolveGithubCommit(qualified, fetcher)).rejects.toThrow(
    'Set GH_TOKEN or GITHUB_TOKEN for a higher limit',
  )
})

test('reads verified UTF-8 text from an exact commit within the source path', async () => {
  const scoped = { ...source, path: 'packs/team' }
  const text = '# Review\n\nUse résumé-safe UTF-8.\n'.repeat(20)
  const { fetcher, calls } = github({
    [`${repoRoute}/contents/packs/team/review/1.0.0.json?ref=${commit}`]: blob(
      text,
      'packs/team/review/1.0.0.json',
    ),
    [`${repoRoute}/contents/packs/team/my%20notes%23.md?ref=${commit}`]: blob(
      'ok',
      'packs/team/my notes#.md',
    ),
  })
  expect(
    await readGithubText(scoped, commit, 'review/1.0.0.json', fetcher),
  ).toBe(text)
  expect(await readGithubText(scoped, commit, 'my notes#.md', fetcher)).toBe(
    'ok',
  )
  expect(
    calls.every((call) => call.url.startsWith(`${repoRoute}/contents/`)),
  ).toBe(true)
})

test('rejects directories, links, oversized, corrupted and non-UTF-8 files', async () => {
  const url = `${repoRoute}/contents/a.md?ref=${commit}`
  const file = blob('hello', 'a.md')
  const cases: [unknown, string][] = [
    [
      [{ type: 'file', name: 'x', path: 'a.md/x' }],
      'is a directory, not a file',
    ],
    [
      { type: 'symlink', path: 'a.md', target: '../../etc/passwd' },
      'Atlas does not follow symbolic links',
    ],
    [{ ...file, path: 'b.md' }, 'Atlas does not follow symbolic links'],
    [{ type: 'submodule', path: 'a.md' }, 'not a regular file'],
    [
      { ...file, size: 2 * 1024 * 1024, encoding: 'none', content: '' },
      'Atlas reads source files up to 1 MiB',
    ],
    [{ ...file, sha: other }, 'does not match its Git object ID'],
    [{ ...file, size: 4 }, 'does not match its Git object ID'],
    [{ ...file, content: '!!!!' }, 'unexpected response'],
    [{ ...file, encoding: 'utf-8' }, 'unexpected response'],
    [{ ...blob('x', 'a.md'), ...invalidUtf8() }, 'not valid UTF-8 text'],
  ]
  for (const [body, message] of cases) {
    const { fetcher } = github({ [url]: body })
    await expect(
      readGithubText(source, commit, 'a.md', fetcher),
    ).rejects.toThrow(message)
  }
  const exists = github({ [repoRoute]: {} })
  await expect(
    readGithubText(source, commit, 'a.md', exists.fetcher),
  ).rejects.toThrow(`Cannot find a.md in mivern/handbook at commit ${commit}`)
})

function invalidUtf8() {
  const bytes = Buffer.from([0xff, 0xfe, 0x41])
  const sha = createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')
  return { size: bytes.length, content: bytes.toString('base64'), sha }
}

test('lists sorted regular file names for manifest discovery', async () => {
  const entry = (name: string, type = 'file', prefix = 'packs/react/') => ({
    name,
    type,
    path: `${prefix}${name}`,
    sha: commit,
  })
  const { fetcher, calls } = github({
    [`${repoRoute}/contents/packs/react?ref=${commit}`]: [
      entry('2.0.0.json'),
      entry('1.0.0'),
      entry('1.0.0-dir', 'dir'),
      entry('latest.json', 'symlink'),
      entry('vendored', 'submodule'),
      entry('a\\b.json'),
      entry('1.0.0.json'),
    ],
    [`${repoRoute}/contents?ref=${commit}`]: [
      entry('atlas.json', 'file', ''),
      entry('packs', 'dir', ''),
    ],
  })
  expect(
    await listGithubDirectory(
      { ...source, path: 'packs' },
      commit,
      'react',
      fetcher,
    ),
  ).toEqual(['1.0.0', '1.0.0.json', '2.0.0.json'])
  expect(await listGithubDirectory(source, commit, '', fetcher)).toEqual([
    'atlas.json',
  ])
  expect(calls.map((call) => call.url)).toEqual([
    `${repoRoute}/contents/packs/react?ref=${commit}`,
    `${repoRoute}/contents?ref=${commit}`,
  ])
})

test('rejects non-directories, truncated listings and inconsistent entries', async () => {
  const url = `${repoRoute}/contents/packs?ref=${commit}`
  const cases: [unknown, string][] = [
    [blob('x', 'packs'), 'packs in mivern/handbook is not a directory'],
    [
      Array.from({ length: 1000 }, (_, index) => ({
        name: `${index}.json`,
        type: 'file',
        path: `packs/${index}.json`,
      })),
      '1000 or more entries',
    ],
    [
      [{ name: 'x.json', type: 'file', path: 'other/x.json' }],
      'unexpected response',
    ],
    [
      [{ name: 'a/b.json', type: 'file', path: 'packs/a/b.json' }],
      'unexpected response',
    ],
    [
      [
        { name: 'x.json', type: 'file', path: 'packs/x.json' },
        { name: 'x.json', type: 'file', path: 'packs/x.json' },
      ],
      'unexpected response',
    ],
    [[{ name: 'x.json', path: 'packs/x.json' }], 'unexpected response'],
  ]
  for (const [body, message] of cases) {
    const { fetcher } = github({ [url]: body })
    await expect(
      listGithubDirectory(source, commit, 'packs', fetcher),
    ).rejects.toThrow(message)
  }
  const exists = github({ [repoRoute]: {} })
  await expect(
    listGithubDirectory(source, commit, 'packs', exists.fetcher),
  ).rejects.toThrow(
    `Cannot find directory packs in mivern/handbook at commit ${commit}`,
  )
})
