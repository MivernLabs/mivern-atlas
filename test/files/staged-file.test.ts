import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { fileIdentity, stageFile, writePath } from '../../src/files/index.ts'
import { homesSupport, guidanceSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = guidanceSupport

const failing = (code: string) => () => {
  throw Object.assign(new Error(`${code}: injected`), { code })
}

// A read-only guide shows that publish and restore keep the mode. Windows
// keeps only the read-only attribute, and a rename cannot replace a file
// that has it unless Atlas clears it first (#85).
function guide() {
  const cwd = fixture()
  const path = join(cwd, 'AGENTS.md')
  fs.writeFileSync(path, '# Mine\r\n')
  fs.chmodSync(path, 0o444)

  return { cwd, path, before: fs.readFileSync(path) }
}

function readOnly(path: string) {
  return (fs.statSync(path).mode & 0o222) === 0
}

test('restore puts back the replaced file with its identity', () => {
  const { cwd, path, before } = guide()
  const identity = fileIdentity(path)
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  staged.publish()

  expect(fs.readFileSync(path, 'utf8')).toBe('# New\n')
  expect(readOnly(path)).toBe(true)
  expect(staged.restore()).toBe(true)
  staged.discard()

  expect(fs.readFileSync(path)).toEqual(before)
  expect(readOnly(path)).toBe(true)
  expect(fileIdentity(path)).toBe(identity)
  expect(fs.lstatSync(path).nlink).toBe(1)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('without hard links, restore puts back the bytes and the mode', () => {
  const { cwd, path, before } = guide()
  const mode = fs.statSync(path).mode

  const unsupported = () => {
    throw Object.assign(new Error('Hard link unavailable'), { code: 'ENOTSUP' })
  }

  const staged = stageFile(path, 'replace', before, { link: unsupported })
  staged.write('# New\n')
  staged.publish()
  staged.restore()
  staged.discard()

  expect(fs.readFileSync(path)).toEqual(before)
  expect(fs.statSync(path).mode).toBe(mode)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a rename that fails removes the second link to the original', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')

  const rename = spyOn(fs, 'renameSync').mockImplementation(() => {
    throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })
  })

  try {
    expect(() => staged.publish()).toThrow('EBUSY: resource busy')
  } finally {
    rename.mockRestore()
  }

  expect(fs.lstatSync(path).nlink).toBe(1)
  expect(readOnly(path)).toBe(true)
  expect(staged.restore()).toBe(false)
  staged.discard()
  expect(fs.readFileSync(path)).toEqual(before)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a removal that Atlas puts back keeps the identity', () => {
  const { cwd, path, before } = guide()
  const identity = fileIdentity(path)
  const staged = stageFile(path, 'remove', undefined)
  staged.publish()

  expect(fs.existsSync(path)).toBe(false)
  expect(staged.restore()).toBe(true)
  staged.discard()
  expect(fs.readFileSync(path)).toEqual(before)
  expect(fileIdentity(path)).toBe(identity)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a second write replaces the staged content and leaves no file behind', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)
  staged.write('# First\n')
  staged.write('# Second\n')
  staged.publish()
  staged.discard()

  expect(fs.readFileSync(path, 'utf8')).toBe('# Second\n')
  expect(readOnly(path)).toBe(true)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a read-only guide is replaced, stays read-only and leaves no staged file', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  staged.publish()
  staged.discard()

  expect(fs.readFileSync(path, 'utf8')).toBe('# New\n')
  expect(readOnly(path)).toBe(true)
  expect(fs.lstatSync(path).nlink).toBe(1)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a staged file of a read-only guide leaves with its folder after a failed rename', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  const rename = spyOn(fs, 'renameSync').mockImplementation(failing('EBUSY'))

  try {
    expect(() => staged.publish()).toThrow('EBUSY: injected')
  } finally {
    rename.mockRestore()
  }

  staged.discard()

  expect(fs.readFileSync(path)).toEqual(before)
  expect(readOnly(path)).toBe(true)
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('another link to a read-only guide keeps its bytes and attribute', () => {
  const { cwd, path, before } = guide()
  const other = join(cwd, 'other.md')
  fs.linkSync(path, other)
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  staged.publish()
  staged.discard()

  expect(fs.readFileSync(path, 'utf8')).toBe('# New\n')
  expect(readOnly(path)).toBe(true)
  expect(fs.readFileSync(other)).toEqual(before)
  expect(readOnly(other)).toBe(true)
  expect(fs.readdirSync(cwd).sort()).toEqual(['AGENTS.md', 'other.md'])
})

test('a restore whose rename fails keeps the new guide read-only', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  staged.publish()
  const rename = spyOn(fs, 'renameSync').mockImplementation(failing('EBUSY'))

  try {
    expect(() => staged.restore()).toThrow(
      /^EBUSY: injected\. Its earlier content is in .*\/original\.$/,
    )
  } finally {
    rename.mockRestore()
  }

  expect(fs.readFileSync(path, 'utf8')).toBe('# New\n')
  expect(readOnly(path)).toBe(true)

  for (const entry of fs.readdirSync(cwd))
    if (entry.startsWith('.atlas-write-'))
      fs.rmSync(join(cwd, entry), { recursive: true, force: true })
})

// POSIX replaces a read-only file without changing its mode.
test.skipIf(process.platform !== 'win32')(
  'a read-only attribute that Atlas cannot clear stops the publish with its error',
  () => {
    const { cwd, path, before } = guide()
    const staged = stageFile(path, 'replace', before)
    staged.write('# New\n')
    const chmod = spyOn(fs, 'chmodSync').mockImplementation(failing('EPERM'))

    try {
      expect(() => staged.publish()).toThrow(/^EPERM: injected$/)
    } finally {
      chmod.mockRestore()
    }

    staged.discard()

    expect(fs.readFileSync(path)).toEqual(before)
    expect(readOnly(path)).toBe(true)
    expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
  },
)

test.skipIf(process.platform !== 'win32')(
  'a read-only attribute that Atlas cannot set again after a failed rename is named',
  () => {
    const { path, before } = guide()
    const staged = stageFile(path, 'replace', before)
    staged.write('# New\n')
    const clear = fs.chmodSync
    const rename = spyOn(fs, 'renameSync').mockImplementation(failing('EBUSY'))

    const chmod = spyOn(fs, 'chmodSync').mockImplementation((file, mode) => {
      if (mode !== 0o666) failing('EPERM')()

      clear(file, mode)
    })

    try {
      expect(() => staged.publish()).toThrow(
        /^EBUSY: injected\. .*AGENTS\.md is no longer read-only\. Set the attribute again if you need it\.$/,
      )
    } finally {
      rename.mockRestore()
      chmod.mockRestore()
    }

    staged.discard()

    expect(fs.readFileSync(path)).toEqual(before)
  },
)

test('a write that fails leaves no staged file behind', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)

  const write = spyOn(fs, 'writeFileSync').mockImplementationOnce(
    failing('ENOSPC'),
  )

  try {
    expect(() => staged.write('# New\n')).toThrow('ENOSPC: injected')
  } finally {
    write.mockRestore()
  }

  staged.write('# New\n')
  staged.publish()
  staged.discard()

  expect(fs.readFileSync(path, 'utf8')).toBe('# New\n')
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test('a second link that Atlas cannot remove is named with its folder', () => {
  const { cwd, path, before } = guide()
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  const rename = spyOn(fs, 'renameSync').mockImplementation(failing('EBUSY'))
  const unlink = spyOn(fs, 'unlinkSync').mockImplementation(failing('EBUSY'))
  let message = ''

  try {
    staged.publish()
  } catch (error) {
    message = (error as Error).message
  } finally {
    rename.mockRestore()
    unlink.mockRestore()
  }

  const [folder] = fs
    .readdirSync(cwd)
    .filter((entry) => entry.startsWith('.atlas-write-'))

  expect(message).toContain(
    `Atlas left ${join(cwd, folder!).replaceAll('\\', '/')}, which holds a second link to`,
  )

  staged.discard()
  expect(fs.existsSync(join(cwd, folder!, 'original'))).toBe(true)
  fs.rmSync(join(cwd, folder!), { recursive: true, force: true })
})

test('a restore that cannot set the mode says the bytes are back', () => {
  const { path, before } = guide()

  const staged = stageFile(path, 'replace', before, {
    link: failing('ENOTSUP'),
  })

  staged.write('# New\n')
  staged.publish()
  const clear = fs.chmodSync

  // On Windows restore clears the read-only attribute before its rename,
  // and only the mode it sets after the rename fails.
  const chmod = spyOn(fs, 'chmodSync').mockImplementation((file, mode) => {
    if (mode !== 0o666) failing('EPERM')()

    clear(file, mode)
  })

  try {
    expect(() => staged.restore()).toThrow(
      /^Atlas put back .*, but not its mode\. EPERM: injected\.$/,
    )
  } finally {
    chmod.mockRestore()
  }

  staged.discard()
  expect(fs.readFileSync(path)).toEqual(before)
})

test.each(['publish', 'restore'] as const)(
  'retries a busy read-only destination during %s before undoing preparation',
  (phase) => {
    const { cwd, path, before } = guide()
    let calls = 0
    const move = fs.renameSync

    const staged = stageFile(path, 'replace', before, {
      platform: 'win32',
      rename(from, to) {
        if (++calls === (phase === 'publish' ? 1 : 2)) failing('EPERM')()

        move(from, to)
      },
    })

    staged.write('# New\n')

    // Either cleanup would fail while the mocked rename still sees a lock.
    const unlink = spyOn(fs, 'unlinkSync').mockImplementation(failing('EBUSY'))
    const chmod = fs.chmodSync

    const setMode = spyOn(fs, 'chmodSync').mockImplementation((file, mode) => {
      if (file === path && mode !== 0o666 && calls < 3) failing('EPERM')()

      chmod(file, mode)
    })

    try {
      staged.publish((originalLink) => {
        if (originalLink !== undefined)
          expect(() => writePath(cwd, path, true)).toThrow(
            'multiple hard links',
          )

        expect(writePath(cwd, path, true, { originalLink })).toBe(path)
      })

      if (phase === 'restore') expect(staged.restore()).toBe(true)

      expect(calls).toBe(phase === 'publish' ? 2 : 3)
      expect(unlink).not.toHaveBeenCalled()
    } finally {
      setMode.mockRestore()
      unlink.mockRestore()
      staged.discard()
    }

    expect(fs.readFileSync(path, 'utf8')).toBe(
      phase === 'publish' ? '# New\n' : before.toString(),
    )

    expect(readOnly(path)).toBe(true)
    expect(fs.lstatSync(path).nlink).toBe(1)
  },
)

test('keeps a replacement journal that arrived while the rename was busy', () => {
  const { cwd } = guide()
  const path = join(cwd, 'journal.json')
  const other = join(cwd, 'replacement.json')
  fs.writeFileSync(path, '{}\n')
  fs.writeFileSync(other, '{"other":true}\n')
  let calls = 0

  const staged = stageFile(path, 'replace', undefined, {
    platform: 'win32',
    rename() {
      calls++
      fs.renameSync(other, path)
      failing('EPERM')()
    },
  })

  staged.write('{"published":true}\n')

  try {
    expect(() => staged.publish()).toThrow(
      'changed during publication. Rerun the command.',
    )

    expect(calls).toBe(1)
  } finally {
    staged.discard()
  }

  expect(fs.readFileSync(path, 'utf8')).toBe('{"other":true}\n')
})
