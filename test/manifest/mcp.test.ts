import { expect, test } from 'bun:test'
import { type Manifest, parseManifest } from '../../src/manifest/index.ts'

test.each(['project', 'user'] as const)(
  'schema 3 reads stdio MCP selections and schema 2 source routes for %s',
  (profile) => {
    const manifest: Manifest = {
      schema: 3,
      packs: {},
      sources: { team: { guidance: '../guidance', skills: '../skills' } },
      mcp: {
        servers: {
          'A-z_09': {
            command: 'tools',
            args: ['--version'],
            env: ['_TOKEN', 'TOKEN_2'],
            hosts: ['claude'],
          },
        },
      },
    }

    expect(
      parseManifest(JSON.stringify(manifest), 'atlas.json', profile),
    ).toEqual(manifest)
  },
)

test('older schemas and scoped selections reject MCP fields', () => {
  const mcp = { servers: { tools: { command: 'tools' } } }

  for (const schema of [1, 2]) {
    expect(() =>
      parseManifest(JSON.stringify({ schema, packs: {}, mcp }), 'atlas.json'),
    ).toThrow('Unsupported manifest field "mcp".')
  }

  const scoped = { schema: 3, packs: {}, scopes: { apps: { packs: {}, mcp } } }

  expect(() => parseManifest(JSON.stringify(scoped), 'atlas.json')).toThrow(
    'only a packs object',
  )
})

test.each([
  ['an unknown MCP field', { servers: {}, retries: 3 }],
  ['a leading hyphen', { servers: { '-tools': { command: 'tools' } } }],
  ['a leading underscore', { servers: { _tools: { command: 'tools' } } }],
  ['an empty name', { servers: { '': { command: 'tools' } } }],
  [
    'punctuation in a server name',
    { servers: { 'my.tools': { command: 'tools' } } },
  ],
  [
    'an unknown server field',
    { servers: { tools: { command: 'tools', scope: 'user' } } },
  ],
  [
    'a URL transport',
    { servers: { tools: { url: 'https://example.test/mcp' } } },
  ],
  ['an empty command', { servers: { tools: { command: ' ' } } }],
  [
    'a non-string argument',
    { servers: { tools: { command: 'tools', args: [1] } } },
  ],
  [
    'a literal env map',
    { servers: { tools: { command: 'tools', env: { TOKEN: 'secret' } } } },
  ],
  [
    'an env assignment',
    { servers: { tools: { command: 'tools', env: ['TOKEN=value'] } } },
  ],
  [
    'a leading digit in an env name',
    { servers: { tools: { command: 'tools', env: ['0TOKEN'] } } },
  ],
  [
    'an unknown host',
    { servers: { tools: { command: 'tools', hosts: ['none'] } } },
  ],
])('rejects %s', (_name, mcp) => {
  expect(() =>
    parseManifest(JSON.stringify({ schema: 3, packs: {}, mcp }), 'atlas.json'),
  ).toThrow()
})
