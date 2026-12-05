import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, run, removeFixtures } = cliSupport

const ref = 'a'.repeat(40)
const source = { repo: 'example/handbook', ref, path: 'packs' }

afterEach(removeFixtures)

function descriptor(name: string, version: string, description?: string) {
  return JSON.stringify({
    schema: 1,
    name,
    version,
    description,
    resources: [{ kind: 'instructions', path: 'rules.md' }],
  })
}

function githubCatalog(
  files: Record<string, string>,
  missingFromArchive: string[] = [],
) {
  const cwd = fixture()
  const mock = fixture()
  const preload = join(mock, 'github.ts')
  const log = join(mock, 'requests')
  const manifest = join(cwd, 'atlas.json')

  expect(run(cwd, 'init').code).toBe(0)
  const initial = JSON.parse(readFileSync(manifest, 'utf8'))

  writeFileSync(
    manifest,
    JSON.stringify({ ...initial, sources: { team: source } }),
  )

  writeFileSync(
    preload,
    `
    import { appendFileSync } from 'node:fs'
    import { createHash } from 'node:crypto'
    const files = ${JSON.stringify(files)}
    const missing = ${JSON.stringify(missingFromArchive)}
    const base = '/repos/example/handbook'
    const ref = process.env.ATLAS_TEST_REF ?? '${ref}'
    const metadata = (content) => {
      const bytes = Buffer.from(content)
      const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex')
      return { size: bytes.length, sha, content: bytes.toString('base64') }
    }
    globalThis.fetch = async (input, options) => {
      const url = new URL(input)
      const { pathname } = url
      appendFileSync(${JSON.stringify(log)}, url.origin + pathname + url.search + '\\n')
      if (process.env.ATLAS_TEST_OFFLINE) throw new Error('Unexpected fetch')
      if (pathname === base + '/git/trees/' + ref && url.search === '?recursive=1') {
        if (process.env.ATLAS_TEST_TREE_STATUS === 'truncated') return Response.json({ truncated: true, tree: [] })
        const status = Number(process.env.ATLAS_TEST_TREE_STATUS)
        if (status) return new Response(null, { status, headers: { 'x-ratelimit-remaining': status === 429 ? '0' : '10' } })
        return Response.json({
          truncated: false,
          tree: [
            { path: 'packs', type: 'tree', mode: '040000' },
            ...Object.entries(files).map(([path, content]) => {
              const { sha, size } = metadata(content)
              return { path: 'packs/' + path, sha, size, type: 'blob', mode: '100644' }
            }),
          ],
        })
      }
      if (pathname === base + '/tarball/' + ref) {
        return Response.redirect('https://codeload.github.com/example/handbook/legacy.tar.gz/' + ref + '?token=download')
      }
      if (url.origin === 'https://codeload.github.com') {
        if (options.headers.has('Authorization')) throw new Error('Token forwarded')
        const entries = Object.entries(files)
          .filter(([path]) => !missing.includes(path))
          .map(([path, content]) => ['example-handbook-aaaaaaa/packs/' + path, content])
        const archive = new Bun.Archive(Object.fromEntries(entries), { compress: 'gzip' })
        return new Response(await archive.blob())
      }
      if (pathname === base && process.env.ATLAS_TEST_TREE_STATUS === '404')
        return new Response(null, { status: 404 })
      if (url.searchParams.get('ref') !== ref) throw new Error('Unexpected ref')
      const path = pathname.split('/contents/packs/')[1]
      if (path === 'review') return Response.json(Object.keys(files)
        .filter((name) => name.startsWith('review/'))
        .map((name) => ({ type: 'file', name: name.split('/')[1], path: 'packs/' + name })))
      if (Object.hasOwn(files, path)) {
        return Response.json({ type: 'file', path: 'packs/' + path, encoding: 'base64', ...metadata(files[path]) })
      }
      throw new Error('Unexpected GitHub request')
    }
    `,
  )

  return {
    cwd,
    manifest,
    requests: () =>
      existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    invoke: (
      args: string[],
      status?: number | 'truncated',
      commit?: string,
    ) => {
      const result = Bun.spawnSync(
        [process.execPath, '--preload', preload, cli, ...args],
        {
          cwd,
          env: githubFixtureEnvironment(fixture(), {
            GH_TOKEN: 'fixture-token',
            GITHUB_TOKEN: '',
            ATLAS_TEST_REF: commit,
            ATLAS_TEST_TREE_STATUS: status?.toString(),
            ATLAS_TEST_OFFLINE: args.includes('--offline') ? '1' : undefined,
          }),
        },
      )

      return {
        code: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
      }
    },
  }
}

test('a changed GitHub pack keeps the existing recovery advice', () => {
  const { invoke, manifest } = githubCatalog({
    'review/1.0.0.json': descriptor('review', '1.0.0'),
    'review/rules.md': '# Changed rules',
  })

  const state = JSON.parse(readFileSync(manifest, 'utf8'))
  state.packs['team/review'] = { version: '1.0.0', sha256: 'a'.repeat(64) }
  writeFileSync(manifest, JSON.stringify(state))

  const sync = invoke(['sync'])
  expect(sync.code).toBe(1)

  expect(sync.stderr).toContain(
    'GitHub pack team/review@1.0.0 changed. Restore its contents and publish changes under a new version file.',
  )

  expect(sync.stderr).not.toContain('atlas remove team/review')
  expect(sync.stderr).not.toContain('atlas add team/review')
})

test.each([1, 5, 20])(
  'lists %i packs in three requests cold and zero warm with identical JSON',
  (count) => {
    const files: Record<string, string> = {}
    const rows = []

    for (let index = 0; index < count; index++) {
      const name = `notes-${String(index).padStart(2, '0')}`
      const description = `Read note ${index}.`
      files[`${name}/1.0.0.json`] = descriptor(name, '1.0.0', 'Old version')

      files[`${name}/2.0.0.json`] = descriptor(
        name,
        '2.0.0',
        index % 2 === 0 ? description : undefined,
      )

      files[`${name}/rules.md`] = `# Notes\n\n${description}\n\n## Details`

      rows.push({
        name: `team/${name}`,
        version: '2.0.0',
        description,
        selected: false,
      })
    }

    const { cwd, invoke, requests } = githubCatalog(files)
    const offline = invoke(['packs', '--json', '--offline'])
    expect(offline.code).toBe(0)

    expect(offline.stderr).toContain(
      'Atlas is offline, so GitHub sources list only verified cached pins.',
    )

    expect(requests()).toEqual([])

    const cold = invoke(['packs', '--json'])
    expect(cold.code).toBe(0)
    expect(cold.stderr).toBe('')

    const expected = [...JSON.parse(offline.stdout), ...rows].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )

    expect(cold.stdout).toBe(JSON.stringify(expected, null, 2) + '\n')
    const fetched = requests()

    expect(fetched).toEqual([
      `https://api.github.com/repos/example/handbook/git/trees/${ref}?recursive=1`,
      `https://api.github.com/repos/example/handbook/tarball/${ref}`,
      `https://codeload.github.com/example/handbook/legacy.tar.gz/${ref}?token=download`,
    ])

    expect(invoke(['packs', '--json'])).toEqual(cold)
    expect(requests()).toEqual(fetched)
    expect(invoke(['packs', '--json', '--offline'])).toEqual(offline)

    const cache = join(cwd, '.atlas', 'cache')

    expect(readFileSync(join(cache, '.gitignore'), 'utf8')).toBe('*\n')

    const snapshot = readdirSync(cache).find((name) =>
      name.startsWith('catalog-'),
    )!

    const path = join(cache, snapshot)

    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace('Read note 0.', 'Corrupted'),
    )

    const corrupt = invoke(['packs', '--json'])
    expect(corrupt.code).toBe(1)
    expect(corrupt.stdout).toBe('')
    expect(corrupt.stderr).toContain('Move it aside')
    expect(requests()).toEqual(fetched)
  },
)

test('fetches again after the configured commit changes', () => {
  const { invoke, manifest, requests } = githubCatalog({})
  expect(invoke(['packs', '--json']).code).toBe(0)
  expect(requests()).toHaveLength(1)
  const next = 'b'.repeat(40)
  const state = JSON.parse(readFileSync(manifest, 'utf8'))
  state.sources.team.ref = next
  writeFileSync(manifest, JSON.stringify(state))

  expect(invoke(['packs', '--json'], undefined, next).code).toBe(0)
  expect(requests()).toHaveLength(2)
  expect(requests()[1]).toContain(next)
  expect(invoke(['packs', '--json'], undefined, next).code).toBe(0)
  expect(requests()).toHaveLength(2)
})

test('warns about malformed and unreadable GitHub packs and keeps listing the catalog', () => {
  const { invoke, requests } = githubCatalog({
    'broken/1.0.0.json': 'not JSON',
    'missing/1.0.0.json': descriptor('missing', '1.0.0'),
    'valid/1.0.0.json': descriptor('valid', '1.0.0'),
    'valid/rules.md': '# Valid rules',
  })

  const result = invoke(['packs', '--json'])
  expect(result.code).toBe(0)
  expect(result.stderr).toContain('Skipped pack team/broken.')
  expect(result.stderr).toContain('Expected JSON.')

  expect(result.stderr).toContain(
    'Skipped pack team/missing. Cannot find missing/rules.md in the catalog.',
  )

  expect(
    JSON.parse(result.stdout).filter(({ name }: { name: string }) =>
      name.startsWith('team/'),
    ),
  ).toEqual([
    {
      name: 'team/valid',
      version: '1.0.0',
      description: 'Valid rules',
      selected: false,
    },
  ])

  expect(invoke(['packs', '--json'])).toEqual(result)
  expect(requests()).toHaveLength(3)
})

test('fails without caching when the GitHub archive omits a tree entry', () => {
  const { cwd, invoke, requests } = githubCatalog(
    {
      'notes/1.0.0.json': descriptor('notes', '1.0.0'),
      'notes/rules.md': '# Notes',
    },
    ['notes/rules.md'],
  )

  const result = invoke(['packs', '--json'])
  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')

  expect(result.stderr).toContain(
    'GitHub repository example/handbook did not return notes/rules.md.',
  )

  expect(requests()).toHaveLength(3)
  expect(existsSync(join(cwd, '.atlas', 'cache'))).toBe(false)
})

test.each([
  [401, 'GitHub rejected the token'],
  [403, 'GitHub denied access'],
  [404, 'Cannot find GitHub repository example/handbook.'],
  [429, 'list packs from source team'],
  [503, 'GitHub returned HTTP 503'],
])('fails when the GitHub source returns HTTP %i', (status, message) => {
  const { cwd, invoke } = githubCatalog({})
  const result = invoke(['packs', '--json'], status)
  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain(message)
  expect(existsSync(join(cwd, '.atlas', 'cache'))).toBe(false)
})

test('fails a truncated tree without caching a partial catalog', () => {
  const { cwd, invoke, requests } = githubCatalog({})
  const result = invoke(['packs', '--json'], 'truncated')
  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('GitHub truncated the repository tree.')
  expect(requests()).toHaveLength(1)
  expect(existsSync(join(cwd, '.atlas', 'cache'))).toBe(false)
})

test('only lists verified GitHub pins offline and preserves their Markdown description', () => {
  const { invoke, manifest, requests } = githubCatalog({
    'review/1.0.0.json': descriptor('review', '1.0.0'),
    'review/1.2.0.json': descriptor(
      'review',
      '1.2.0',
      'Code review checklists',
    ),
    'review/rules.md': '# Code review',
  })

  expect(invoke(['packs', '--json']).code).toBe(0)

  expect(invoke(['packs', '--json', '--offline']).stdout).not.toContain(
    'team/review',
  )

  expect(invoke(['add', 'team/review@1.0.0']).code).toBe(0)

  const row = {
    name: 'team/review',
    version: '1.0.0',
    description: 'Code review',
    selected: true,
  }

  const fetched = requests()

  expect(
    JSON.parse(invoke(['packs', '--json', '--offline']).stdout),
  ).toContainEqual(row)

  expect(JSON.parse(invoke(['packs', '--json']).stdout)).toContainEqual({
    ...row,
    version: '1.2.0',
    description: 'Code review checklists',
  })

  expect(requests()).toEqual(fetched)

  const update = invoke(['update', 'team/review'])
  expect(update.code).toBe(0)
  expect(update.stdout).toContain('Updated 1 pack pin')

  expect(
    JSON.parse(invoke(['packs', '--json', '--offline']).stdout),
  ).toContainEqual({
    ...row,
    version: '1.2.0',
  })

  expect(
    JSON.parse(readFileSync(manifest, 'utf8')).packs['team/review'].version,
  ).toBe('1.2.0')
})
