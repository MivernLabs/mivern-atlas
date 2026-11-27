import { rmSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { fixtures } from '../support/scopes.ts'
import { parseManifest } from '../../src/manifest/index.ts'
import { parseLockfile } from '../../src/lock/index.ts'

afterEach(() => {
  for (const cwd of fixtures.splice(0))
    rmSync(cwd, { recursive: true, force: true })
})

test('reads project scope pins in the same forms as root pins', () => {
  const raw =
    '{"schema":1,"packs":{"core":"1.0.0"},"sources":{"team":"./catalog"},"scopes":{"apps/control plane":{"packs":{"rails":"1.0.0","team/check":{"version":"2.0.0","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}}}}'
  expect(parseManifest(raw, 'atlas.json')).toEqual({
    schema: 1,
    sources: { team: './catalog' },
    packs: { core: '1.0.0' },
    scopes: {
      'apps/control plane': {
        packs: {
          rails: '1.0.0',
          'team/check': {
            version: '2.0.0',
            sha256:
              'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          },
        },
      },
    },
  })
  expect(() => parseManifest(raw, '~/.atlas/atlas.json', 'user')).toThrow(
    'only supported in project manifests',
  )
})

test.each([
  '',
  '.',
  './frontend',
  'frontend/.',
  'frontend/..',
  '../frontend',
  'pkg/../frontend',
  '/frontend',
  'frontend/',
  'pkg//frontend',
  'pkg\\frontend',
  'C:/frontend',
  'C:frontend',
  'a\u0000b',
  'a\nb',
  '.atlas/scopes',
  '.agents/skills',
  'pkg/.claude',
  '.git/hooks',
  'pkg/node_modules/ui',
  'pkg/.GIT',
])('rejects scope path %j', (path) => {
  const raw = JSON.stringify({
    schema: 1,
    packs: {},
    scopes: { [path]: { packs: {} } },
  })
  expect(() => parseManifest(raw, 'atlas.json')).toThrow('Invalid scope path')
  expect(() => parseLockfile(raw)).toThrow('Invalid scope path')
})

test('rejects malformed scope groups and pins', () => {
  const parse = (scopes: unknown) =>
    parseManifest(
      JSON.stringify({ schema: 1, packs: {}, scopes }),
      'atlas.json',
    )
  expect(() => parse([])).toThrow('Expected a scopes object')
  expect(() => parse({ frontend: { packs: {}, sources: {} } })).toThrow(
    'contain only a packs object',
  )
  expect(() => parse({ frontend: {} })).toThrow('contain only a packs object')
  expect(() => parse({ frontend: { packs: { react: 'latest' } } })).toThrow(
    'Invalid pack pin in atlas.json scopes["frontend"]: react.',
  )
  expect(() =>
    parse({ frontend: { packs: { 'team/react': '1.0.0' } } }),
  ).toThrow('Invalid pack pin')
})
