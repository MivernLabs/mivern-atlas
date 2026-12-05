import { beforeEach, afterEach, test, expect } from 'bun:test'
import {
  resolveGithubCommit,
  withGithubCatalogFiles,
} from '../../src/github/index.ts'
import { githubSupport } from '../support/index.ts'

const { clearTokens, restoreTokens, github, repoRoute, commit, source } =
  githubSupport

type Handler = githubSupport.Handler

beforeEach(clearTokens)
afterEach(restoreTokens)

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
    'Set GH_TOKEN or GITHUB_TOKEN or sign in with gh for a higher limit',
  )
})

test('reports a corrupt archive without claiming it exceeded the limit', async () => {
  const { fetcher } = github({
    [`${repoRoute}/git/trees/${commit}?recursive=1`]: {
      tree: [],
      truncated: false,
    },
    [`${repoRoute}/tarball/${commit}`]: () => new Response('not gzip'),
  })

  await expect(
    withGithubCatalogFiles(
      { ...source, ref: commit },
      ({ read }) => read(),
      undefined,
      fetcher,
    ),
  ).rejects.toThrow('The GitHub archive is invalid or expands beyond 64 MiB.')
})
