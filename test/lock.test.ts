import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  guidanceDigest,
  parseLockfile,
  readCachedPack,
  serializeLockfile,
  writeCachedPack,
  type LockedPack,
  type Lockfile,
} from '../src/lock/index.ts'

const lockModule = fileURLToPath(
  new URL('../src/lock/index.ts', import.meta.url),
)
const directories: string[] = []

function workspace() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-lock-')))
  directories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

const digestA = 'a'.repeat(64)
const digestB = 'b'.repeat(64)
const commit = '0123456789abcdef0123456789abcdef01234567'

function pinFor(markdown: string): LockedPack {
  return {
    version: '1.0.0',
    sha256: guidanceDigest(markdown),
    source: 'local:packs',
  }
}

function lockJson(packs: unknown, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ schema: 1, packs, ...extra })
}

function failure(action: () => unknown) {
  try {
    action()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected the call to throw.')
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

describe('verified content cache', () => {
  const markdown = '# React rules\n\nPrefer server state libraries.\n'

  test('returns undefined when the directory or entry is missing', () => {
    const root = workspace()
    expect(
      readCachedPack(join(root, 'cache'), pinFor(markdown)),
    ).toBeUndefined()
    mkdirSync(join(root, 'cache'))
    expect(
      readCachedPack(join(root, 'cache'), pinFor(markdown)),
    ).toBeUndefined()
  })

  test('stores content under its digest and reads back the normalized pack', () => {
    const root = workspace()
    const directory = join(root, '.atlas', 'cache')
    const pin = pinFor(markdown)
    writeCachedPack(
      directory,
      pin,
      '\r\n' + markdown.replaceAll('\n', '\r\n') + '\r\n',
    )
    expect(readdirSync(directory)).toEqual([`${pin.sha256}.md`])
    expect(readFileSync(join(directory, `${pin.sha256}.md`), 'utf8')).toBe(
      markdown,
    )
    expect(readCachedPack(directory, pin)).toBe(markdown.trim())
    expect(guidanceDigest(readCachedPack(directory, pin)!)).toBe(pin.sha256)
  })

  test('keys the entry by digest only, whatever the other pin fields say', () => {
    const root = workspace()
    const pin = {
      ...pinFor(markdown),
      source: '../../escape/../x',
      version: '9.9.9',
      commit,
    }
    writeCachedPack(root, pin, markdown)
    expect(readdirSync(root)).toEqual([`${pin.sha256}.md`])
    expect(
      readCachedPack(root, { ...pin, source: 'other', version: '1.0.0' }),
    ).toBe(markdown.trim())
  })

  test('refuses invalid digests before touching the filesystem', () => {
    const root = workspace()
    const directory = join(root, 'cache')
    for (const sha256 of [
      '',
      '../../etc/passwd',
      'A'.repeat(64),
      'a'.repeat(63),
      `${'a'.repeat(64)}/../x`,
      `${'a'.repeat(64)}\n`,
    ]) {
      const pin = { version: '1.0.0', sha256, source: 's' }
      expect(failure(() => readCachedPack(directory, pin))).toContain(
        '64 lowercase hexadecimal',
      )
      expect(
        failure(() => writeCachedPack(directory, pin, markdown)),
      ).toContain('64 lowercase hexadecimal')
    }
    expect(
      failure(() => readCachedPack(directory, null as unknown as LockedPack)),
    ).toContain('64 lowercase hexadecimal')
    expect(existsSync(directory)).toBe(false)
    expect(readdirSync(root)).toEqual([])
  })

  test('refuses to cache content that does not match the pin, leaving nothing behind', () => {
    const root = workspace()
    const directory = join(root, 'cache')
    expect(
      failure(() =>
        writeCachedPack(directory, pinFor(markdown), markdown + 'tampered'),
      ),
    ).toContain('does not match its pinned sha256')
    expect(existsSync(directory)).toBe(false)
    mkdirSync(directory)
    expect(
      failure(() => writeCachedPack(directory, pinFor(markdown), 'other')),
    ).toContain('does not match')
    expect(readdirSync(directory)).toEqual([])
  })

  test('detects corrupt or edited entries on read and preserves them', () => {
    const root = workspace()
    const pin = pinFor(markdown)
    const file = join(root, `${pin.sha256}.md`)
    writeFileSync(file, '# React rules\n\nEdited by hand.\n')
    expect(failure(() => readCachedPack(root, pin))).toContain(
      'do not match sha256',
    )
    expect(failure(() => writeCachedPack(root, pin, markdown))).toContain(
      'do not match sha256',
    )
    expect(readFileSync(file, 'utf8')).toBe(
      '# React rules\n\nEdited by hand.\n',
    )
    expect(readdirSync(root)).toEqual([`${pin.sha256}.md`])

    writeFileSync(file, '')
    expect(failure(() => readCachedPack(root, pin))).toContain('do not match')
    expect(readFileSync(file, 'utf8')).toBe('')
  })

  test('rejects invalid UTF-8 rather than hashing replacement characters', () => {
    const root = workspace()
    const bytes = Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a])
    const pin = {
      version: '1.0.0',
      sha256: createHash('sha256')
        .update(bytes.toString('utf8').trim())
        .digest('hex'),
      source: 's',
    }
    writeFileSync(join(root, `${pin.sha256}.md`), bytes)
    expect(failure(() => readCachedPack(root, pin))).toContain(
      'not valid UTF-8',
    )
  })

  test('tolerates whitespace-only differences because the digest is normalized', () => {
    const root = workspace()
    const pin = pinFor(markdown)
    writeFileSync(
      join(root, `${pin.sha256}.md`),
      '\r\n' + markdown.replaceAll('\n', '\r\n') + '\r\n\r\n',
    )
    expect(readCachedPack(root, pin)).toBe(markdown.trim())
  })

  test('writing is idempotent and keeps the existing entry', () => {
    const root = workspace()
    const pin = pinFor(markdown)
    writeCachedPack(root, pin, markdown)
    const file = join(root, `${pin.sha256}.md`)
    const before = Bun.file(file).lastModified
    chmodSync(file, 0o444)
    writeCachedPack(root, pin, markdown)
    expect(Bun.file(file).lastModified).toBe(before)
    expect(readdirSync(root)).toEqual([`${pin.sha256}.md`])
  })

  test('does not follow a symbolic link at the entry, for reads or writes', () => {
    const root = workspace()
    const cache = join(root, 'cache')
    mkdirSync(cache)
    const pin = pinFor(markdown)
    const victim = join(root, 'victim.md')
    writeFileSync(victim, markdown)
    symlinkSync(victim, join(cache, `${pin.sha256}.md`))
    expect(failure(() => readCachedPack(cache, pin))).toContain('symbolic link')
    expect(failure(() => writeCachedPack(cache, pin, markdown))).toContain(
      'symbolic link',
    )
    expect(readFileSync(victim, 'utf8')).toBe(markdown)

    // A dangling link must not be written through either.
    const other = pinFor('# Other\n')
    const missing = join(root, 'missing.md')
    symlinkSync(missing, join(cache, `${other.sha256}.md`))
    expect(failure(() => writeCachedPack(cache, other, '# Other\n'))).toContain(
      'symbolic link',
    )
    expect(existsSync(missing)).toBe(false)
    expect(
      readdirSync(cache).filter((name) => name.startsWith('.tmp-')),
    ).toEqual([])
  })

  test('does not follow a symbolic link or file used as the cache directory', () => {
    const root = workspace()
    const real = join(root, 'real')
    mkdirSync(real)
    symlinkSync(real, join(root, 'linked'))
    const pin = pinFor(markdown)
    expect(failure(() => readCachedPack(join(root, 'linked'), pin))).toContain(
      'real directory',
    )
    expect(
      failure(() => writeCachedPack(join(root, 'linked'), pin, markdown)),
    ).toContain('real directory')
    expect(readdirSync(real)).toEqual([])

    writeFileSync(join(root, 'file'), 'x')
    expect(failure(() => readCachedPack(join(root, 'file'), pin))).toContain(
      'real directory',
    )
    expect(
      failure(() => writeCachedPack(join(root, 'file'), pin, markdown)),
    ).toContain('real directory')
    expect(readFileSync(join(root, 'file'), 'utf8')).toBe('x')
  })

  test('refuses a non-file entry such as a directory', () => {
    const root = workspace()
    const pin = pinFor(markdown)
    mkdirSync(join(root, `${pin.sha256}.md`))
    expect(failure(() => readCachedPack(root, pin))).toContain(
      'not a regular file',
    )
    expect(failure(() => writeCachedPack(root, pin, markdown))).toContain(
      'not a regular file',
    )
  })

  test('never executes cached content', () => {
    const root = workspace()
    const marker = join(root, 'ran')
    const script = `#!/bin/sh\ntouch ${marker}\n`
    const pin = pinFor(script)
    writeCachedPack(root, pin, script)
    expect(readCachedPack(root, pin)).toBe(script.trim())
    expect(existsSync(marker)).toBe(false)
    expect(statExecutable(join(root, `${pin.sha256}.md`))).toBe(false)
  })

  test('concurrent commands can publish the same entry without conflict or leftovers', async () => {
    const root = workspace()
    const cache = join(root, 'cache')
    const pin = pinFor(markdown)
    const code = `
      import { writeCachedPack, readCachedPack } from ${JSON.stringify(lockModule)};
      const [directory, sha256, text] = process.argv.slice(1);
      const pin = { version: "1.0.0", sha256, source: "s" };
      for (let i = 0; i < 20; i++) {
        writeCachedPack(directory, pin, text);
        if (readCachedPack(directory, pin) !== text.trim()) throw new Error("bad read");
      }
    `
    const children = Array.from({ length: 6 }, () =>
      Bun.spawn([process.execPath, '-e', code, cache, pin.sha256, markdown], {
        stdout: 'pipe',
        stderr: 'pipe',
      }),
    )
    const results = await Promise.all(
      children.map(async (child) => ({
        code: await child.exited,
        stderr: await new Response(child.stderr).text(),
      })),
    )
    expect(
      results.map((result) => result.stderr.trim()).filter(Boolean),
    ).toEqual([])
    expect(results.map((result) => result.code)).toEqual(Array(6).fill(0))
    expect(readdirSync(cache)).toEqual([`${pin.sha256}.md`])
    expect(readCachedPack(cache, pin)).toBe(markdown.trim())
  })
})

function statExecutable(path: string) {
  return (statSync(path).mode & 0o111) !== 0
}
