import { randomBytes } from 'node:crypto'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'bun:test'
import {
  listGithubEntries,
  readGithubFile,
  resolveGithubCommit,
  withGithubCatalogFiles,
} from '../../src/github/index.ts'
import { gitBlobId } from '../../src/github/repository.ts'
import { githubSupport } from '../support/index.ts'
import { gitFixtures, catalog, note, markdown } from './git-fixture.ts'

const { github, repoRoute } = githubSupport
const fixtures = gitFixtures()
const { git, createRepository, githubFixture, remote } = fixtures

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
      { name: 'link.md', path: 'packs/review/link.md', type: 'symlink' },
    ],
    [`${repoRoute}/contents/packs/review/link.md?ref=${sha}`]: {
      type: 'symlink',
      path: 'packs/review/link.md',
    },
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

    await expect(
      readGithubFile(catalog, commit, 'review/link.md', fetcher),
    ).rejects.toThrow('Atlas does not follow symbolic links or submodules.')

    return {
      commit,
      listing,
      entries: await listGithubEntries(catalog, commit, 'review', fetcher),
      bytes: await readGithubFile(catalog, commit, markdown, fetcher),
    }
  }

  const expected = await read(publicFixtures.fetcher)
  const protocols: string[] = []

  const actual = await githubFixture(
    () => read(denied.fetcher),
    (_label, protocol) => {
      protocols.push(protocol)

      return protocol === 'https'
        ? pathToFileURL(join(fixtures.fixture, 'missing')).href
        : remote()
    },
  )

  expect(actual).toEqual(expected)
  expect(protocols).toEqual(['https', 'ssh', 'ssh'])
  expect(denied.calls.length).toBe(1)
  expect(readdirSync(fixtures.temp)).toEqual([])
})

test('checks anonymous 404, ambiguous refs, exact commits and invalid Git objects', async () => {
  const sha = createRepository()
  const tree = git('rev-parse', 'HEAD^{tree}')
  git('tag', 'tree', tree)
  const { fetcher } = github({})

  const rest = github({
    [repoRoute]: {},
    [`${repoRoute}/git/ref/tags/tree`]: {
      ref: 'refs/tags/tree',
      object: { type: 'tree', sha: tree },
    },
  }).fetcher

  const failures = await Promise.all(
    [tree, 'refs/tags/tree'].map((ref) =>
      resolveGithubCommit({ ...catalog, ref }, rest).catch(
        (error: Error) => error.message,
      ),
    ),
  )

  await githubFixture(async () => {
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

    for (const [index, ref] of [tree, 'refs/tags/tree'].entries()) {
      const failure = await resolveGithubCommit(
        { ...catalog, ref },
        fetcher,
      ).catch((error: Error) => error.message)

      const expected = failures[index]

      if (expected === undefined) throw new Error('Missing REST fixture result')

      expect(failure).toBe(expected)
    }
  }, remote)

  expect(readdirSync(fixtures.temp)).toEqual([])
})

test('reports both Git attempts and keeps raw output out of the error', async () => {
  const { fetcher } = github({})

  const error = await githubFixture(
    () => resolveGithubCommit(catalog, fetcher),
    () => pathToFileURL(join(fixtures.fixture, 'private-fixture-value')).href,
  ).catch((failure: Error) => failure.message)

  expect(error).toContain('Git over HTTPS failed; Git over SSH failed')
  expect(error).not.toContain('private-fixture-value')
  expect(readdirSync(fixtures.temp)).toEqual([])
})

test('bounds the on-disk pack and expanded catalog before reading a blob', async () => {
  createRepository()
  const { fetcher } = github({})
  const size = 65 * 1024 * 1024

  writeFileSync(
    join(fixtures.repository, 'outside-catalog.bin'),
    randomBytes(size),
  )

  git('add', '-A')
  git('commit', '-m', 'Oversized pack')
  const packed = git('rev-parse', 'HEAD')

  await expect(
    githubFixture(
      () => readGithubFile(catalog, packed, markdown, fetcher),
      remote,
    ),
  ).rejects.toThrow('The GitHub response exceeds 64 MiB')

  git('rm', 'outside-catalog.bin')

  writeFileSync(
    join(fixtures.repository, 'packs', 'expanded.bin'),
    Buffer.alloc(size),
  )

  git('add', '-A')
  git('commit', '-m', 'Oversized catalog')
  const expanded = git('rev-parse', 'HEAD')

  await expect(
    githubFixture(
      () => readGithubFile(catalog, expanded, markdown, fetcher),
      remote,
    ),
  ).rejects.toThrow('The GitHub response exceeds 64 MiB')

  expect(readdirSync(fixtures.temp)).toEqual([])
}, 40_000)
