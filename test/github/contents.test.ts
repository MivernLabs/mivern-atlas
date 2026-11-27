import { createHash } from 'node:crypto'
import { beforeEach, afterEach, test, expect } from 'bun:test'
import {
  saved,
  source,
  github,
  repoRoute,
  commit,
  other,
} from '../support/github.ts'
import { readGithubText, listGithubDirectory } from '../../src/github/index.ts'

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
