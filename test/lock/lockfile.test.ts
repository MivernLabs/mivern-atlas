import { rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { afterEach, describe, test, expect } from 'bun:test'
import { directories, commit, failure } from '../support/lock.ts'
import {
  type Lockfile,
  serializeLockfile,
  parseLockfile,
  guidanceDigest,
} from '../../src/lock/index.ts'

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

const digestA = 'a'.repeat(64)

const digestB = 'b'.repeat(64)

function lockJson(packs: unknown, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ schema: 1, packs, ...extra })
}

describe('lockfile codec', () => {
  const sample: Lockfile = {
    schema: 1,
    packs: {
      'team/react': {
        version: '2.1.0',
        sha256: digestB,
        source: 'github:example/handbook',
        commit,
      },
      core: { version: '1.0.0', sha256: digestA, source: 'atlas' },
    },
  }

  test('serializes deterministically with sorted packs and fixed field order', () => {
    const reordered: Lockfile = {
      schema: 1,
      packs: {
        core: { source: 'atlas', sha256: digestA, version: '1.0.0' },
        'team/react': {
          commit,
          source: 'github:example/handbook',
          sha256: digestB,
          version: '2.1.0',
        },
      },
    }
    const text = serializeLockfile(sample)
    expect(serializeLockfile(reordered)).toBe(text)
    expect(text.endsWith('}\n')).toBe(true)
    expect(Object.keys(JSON.parse(text).packs)).toEqual(['core', 'team/react'])
    expect(Object.keys(JSON.parse(text).packs['team/react'])).toEqual([
      'version',
      'sha256',
      'source',
      'commit',
    ])
  })

  test('round-trips losslessly in both directions', () => {
    const text = serializeLockfile(sample)
    expect(parseLockfile(text)).toEqual(sample)
    expect(serializeLockfile(parseLockfile(text))).toBe(text)
    expect(parseLockfile(serializeLockfile({ schema: 1, packs: {} }))).toEqual({
      schema: 1,
      packs: {},
    })
  })

  test('keeps the source as an opaque string and only an exact commit is recorded', () => {
    const source = 'https://example.com/handbook.git#packs/react?x=1 é'
    const parsed = parseLockfile(
      lockJson({ react: { version: '1.0.0', sha256: digestA, source } }),
    )
    expect(parsed.packs.react).toEqual({
      version: '1.0.0',
      sha256: digestA,
      source,
    })
    expect('commit' in parsed.packs.react!).toBe(false)
    const sha256Commit = 'f'.repeat(64)
    expect(
      parseLockfile(
        lockJson({
          react: {
            version: '1.0.0',
            sha256: digestA,
            source: 's',
            commit: sha256Commit,
          },
        }),
      ).packs.react!.commit,
    ).toBe(sha256Commit)
  })

  test('accepts fields in any order and does not alias the parsed input', () => {
    const parsed = parseLockfile(
      '{"packs":{"core":{"source":"atlas","sha256":"' +
        digestA +
        '","version":"1.0.0"}},"schema":1}',
    )
    expect(parsed).toEqual({
      schema: 1,
      packs: { core: { version: '1.0.0', sha256: digestA, source: 'atlas' } },
    })
    const input = structuredClone(sample)
    const output = parseLockfile(serializeLockfile(input))
    output.packs.core!.version = '9.9.9'
    expect(input.packs.core!.version).toBe('1.0.0')
  })

  test('rejects malformed JSON and a wrong document shape with an actionable message', () => {
    expect(failure(() => parseLockfile('{'))).toContain('not valid JSON')
    expect(failure(() => parseLockfile(''))).toContain('not valid JSON')
    expect(failure(() => parseLockfile('﻿' + lockJson({})))).toContain(
      'not valid JSON',
    )
    expect(failure(() => parseLockfile('[]'))).toContain('JSON object')
    expect(failure(() => parseLockfile('null'))).toContain('JSON object')
    expect(
      failure(() => parseLockfile(JSON.stringify({ schema: 2, packs: {} }))),
    ).toContain('unsupported schema 2')
    expect(
      failure(() => parseLockfile(JSON.stringify({ packs: {} }))),
    ).toContain('unsupported schema')
    expect(
      failure(() => parseLockfile(JSON.stringify({ schema: 1 }))),
    ).toContain('packs must be an object')
    expect(failure(() => parseLockfile(lockJson([])))).toContain(
      'packs must be an object',
    )
    expect(
      failure(() => parseLockfile(lockJson({}, { extra: true }))),
    ).toContain('unsupported field "extra"')
  })

  test('rejects duplicate keys instead of silently keeping the last one', () => {
    const pin = `{"version":"1.0.0","sha256":"${digestA}","source":"atlas"}`
    expect(
      failure(() =>
        parseLockfile(`{"schema":1,"packs":{"core":${pin},"core":${pin}}}`),
      ),
    ).toContain('duplicate key "core"')
    expect(
      failure(() => parseLockfile(`{"schema":1,"schema":1,"packs":{}}`)),
    ).toContain('duplicate key "schema"')
    expect(
      failure(() =>
        parseLockfile(
          `{"schema":1,"packs":{"core":{"version":"1.0.0","version":"2.0.0","sha256":"${digestA}","source":"a"}}}`,
        ),
      ),
    ).toContain('duplicate key "version"')
    // Same key in sibling objects and keys that merely appear inside strings are fine.
    const second = `{"version":"1.0.0","sha256":"${digestB}","source":"\\"core\\":{ \\"schema\\" ,"}`
    expect(
      Object.keys(
        parseLockfile(`{"schema":1,"packs":{"core":${pin},"react":${second}}}`)
          .packs,
      ),
    ).toEqual(['core', 'react'])
  })

  test('rejects pack names that are not safe identifiers', () => {
    const pin = { version: '1.0.0', sha256: digestA, source: 'atlas' }
    for (const name of [
      '',
      'React',
      '../escape',
      'a/../b',
      '/abs',
      'a/b/c',
      'a//b',
      'a/',
      '.hidden',
      'a b',
      'a\\b',
      '__proto__',
      'con\u0000',
      '1pack',
      '-x',
    ]) {
      const text = JSON.stringify({
        schema: 1,
        packs: JSON.parse(`{${JSON.stringify(name)}:${JSON.stringify(pin)}}`),
      })
      expect(failure(() => parseLockfile(text))).toContain('is not allowed')
    }
    expect(
      Object.keys(
        parseLockfile(lockJson({ 'a-1': pin, 'team/a-1': pin })).packs,
      ),
    ).toEqual(['a-1', 'team/a-1'])
  })

  test('rejects invalid pins and names the offending field', () => {
    const good = { version: '1.0.0', sha256: digestA, source: 'atlas' }
    const cases: [Record<string, unknown> | string, string][] = [
      ['x', 'packs.core must be an object'],
      [{ ...good, version: '1.0' }, 'packs.core.version'],
      [{ ...good, version: 'v1.0.0' }, 'packs.core.version'],
      [{ ...good, version: '01.0.0' }, 'packs.core.version'],
      [{ ...good, version: 1 }, 'packs.core.version'],
      [{ ...good, sha256: 'A'.repeat(64) }, 'packs.core.sha256'],
      [{ ...good, sha256: 'a'.repeat(63) }, 'packs.core.sha256'],
      [{ ...good, sha256: undefined }, 'packs.core.sha256'],
      [{ ...good, source: '' }, 'packs.core.source'],
      [{ ...good, source: '   ' }, 'packs.core.source'],
      [{ ...good, source: ' atlas' }, 'packs.core.source'],
      [{ ...good, source: 'at\nlas' }, 'packs.core.source'],
      [{ ...good, source: 'at\u0000las' }, 'packs.core.source'],
      [{ ...good, source: 'x'.repeat(2049) }, 'packs.core.source'],
      [{ ...good, source: 4 }, 'packs.core.source'],
      [{ ...good, commit: 'main' }, 'packs.core.commit'],
      [{ ...good, commit: commit.toUpperCase() }, 'packs.core.commit'],
      [{ ...good, commit: commit.slice(1) }, 'packs.core.commit'],
      [{ ...good, commit: null }, 'packs.core.commit'],
      [
        { ...good, integrity: 'x' },
        'unsupported field "integrity" in packs.core',
      ],
    ]
    for (const [pin, expected] of cases) {
      expect(failure(() => parseLockfile(lockJson({ core: pin })))).toContain(
        expected,
      )
    }
  })

  test('serialization validates its input so a bad lock is never written', () => {
    const bad = {
      schema: 1,
      packs: { '../x': { version: '1.0.0', sha256: digestA, source: 'a' } },
    } as Lockfile
    expect(failure(() => serializeLockfile(bad))).toContain('is not allowed')
    expect(
      failure(() =>
        serializeLockfile({
          schema: 1,
          packs: { core: { version: '1.0.0', sha256: 'x', source: 'a' } },
        }),
      ),
    ).toContain('packs.core.sha256')
    expect(
      failure(() =>
        serializeLockfile({ schema: 2, packs: {} } as unknown as Lockfile),
      ),
    ).toContain('unsupported schema')
    expect(
      failure(() => serializeLockfile(null as unknown as Lockfile)),
    ).toContain('JSON object')
    const extra = {
      schema: 1,
      packs: {
        core: { version: '1.0.0', sha256: digestA, source: 'a', note: 'x' },
      },
    }
    expect(failure(() => serializeLockfile(extra as Lockfile))).toContain(
      'unsupported field "note"',
    )
  })
})

describe('guidanceDigest', () => {
  test('normalizes line endings and surrounding whitespace before hashing', () => {
    const expected = createHash('sha256')
      .update('# Rules\n\nBody')
      .digest('hex')
    expect(guidanceDigest('# Rules\n\nBody')).toBe(expected)
    expect(guidanceDigest('\n  # Rules\r\n\r\nBody \r\n\r\n')).toBe(
      guidanceDigest('# Rules\n\nBody'),
    )
    expect(guidanceDigest('# Rules\n\nBody!')).not.toBe(expected)
    expect(guidanceDigest('a\n b')).not.toBe(guidanceDigest('a\nb'))
    expect(guidanceDigest('')).toBe(
      createHash('sha256').update('').digest('hex'),
    )
  })
})
