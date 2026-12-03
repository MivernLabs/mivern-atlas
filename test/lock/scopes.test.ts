import { test, expect } from 'bun:test'
import { parseLockfile, serializeLockfile } from '../../src/lock/index.ts'

test('keeps unscoped lock bytes and records independent scope versions', () => {
  const old = `{
  "schema": 1,
  "packs": {
    "core": {
      "version": "1.0.0",
      "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "source": "atlas"
    }
  }
}
`

  const unscoped = parseLockfile(old, { label: 'atlas.lock.json', flags: '' })
  expect(serializeLockfile(unscoped)).toBe(old)
  expect(serializeLockfile({ ...unscoped, scopes: {} })).toBe(old)

  const canonical = `{
  "schema": 1,
  "packs": {},
  "scopes": {
    "a/frontend": {
      "packs": {
        "team/check": {
          "version": "1.0.0",
          "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "source": "path:./catalog"
        }
      }
    },
    "server": {
      "packs": {
        "team/check": {
          "version": "2.0.0",
          "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "source": "github:example/catalog:packs",
          "commit": "0123456789abcdef0123456789abcdef01234567"
        }
      }
    }
  }
}
`

  const parsed = parseLockfile(canonical, {
    label: 'atlas.lock.json',
    flags: '',
  })

  expect(parsed.scopes?.['server']?.packs['team/check']?.version).toBe('2.0.0')

  expect(parsed.scopes?.['a/frontend']?.packs['team/check']?.version).toBe(
    '1.0.0',
  )

  const reordered = {
    ...parsed,
    scopes: {
      server: parsed.scopes!.server!,
      'a/frontend': parsed.scopes!['a/frontend']!,
    },
  }

  expect(serializeLockfile(reordered)).toBe(canonical)

  expect(() =>
    parseLockfile(
      '{"schema":1,"packs":{},"scopes":{"server":{"packs":{}},"server":{"packs":{}}}}',
      { label: 'atlas.lock.json', flags: '' },
    ),
  ).toThrow('duplicate key "server"')
})
