import { fileURLToPath } from 'node:url'
import {
  realpathSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  existsSync,
  writeFileSync,
  chmodSync,
  symlinkSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { afterEach, describe, test, expect } from 'bun:test'
import { directories, commit, failure } from '../support/lock.ts'
import {
  type LockedPack,
  guidanceDigest,
  readCachedPack,
  writeCachedPack,
} from '../../src/lock/index.ts'

const lockModule = fileURLToPath(
  new URL('../../src/lock/index.ts', import.meta.url),
)

function workspace() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-lock-')))
  directories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

function pinFor(markdown: string): LockedPack {
  return {
    version: '1.0.0',
    sha256: guidanceDigest(markdown),
    source: 'local:packs',
  }
}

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
