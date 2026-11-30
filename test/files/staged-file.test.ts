import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { fileIdentity, stageFile } from '../../src/files/index.ts'
import { homesSupport, guidanceSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = guidanceSupport

const failing = (code: string) => () => {
  throw Object.assign(new Error(`${code}: injected`), { code })
}

// A read-only guide shows that publish and restore keep the mode. Windows
// keeps only the read-only attribute, and it refuses to replace or delete a
// read-only file unless Atlas clears the attribute first (#85).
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

  const staged = stageFile(path, 'replace', before, unsupported)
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
  const staged = stageFile(path, 'replace', before, failing('ENOTSUP'))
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
