import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { fileIdentity, stageFile } from '../../src/files/index.ts'
import { homesSupport, guidanceSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = guidanceSupport
const windows = process.platform === 'win32'

function guide() {
  const cwd = fixture()
  const path = join(cwd, 'AGENTS.md')
  fs.writeFileSync(path, '# Mine\r\n')

  // A read-only mode shows that restore keeps the mode. Windows keeps no
  // such bits, and it refuses to replace a read-only file (#85).
  if (!windows) fs.chmodSync(path, 0o444)

  return { cwd, path, before: fs.readFileSync(path) }
}

test('restore puts back the replaced file with its identity', () => {
  const { cwd, path, before } = guide()
  const identity = fileIdentity(path)
  const staged = stageFile(path, 'replace', before)
  staged.write('# New\n')
  staged.publish()

  expect(fs.readFileSync(path, 'utf8')).toBe('# New\n')

  if (!windows) expect(fs.statSync(path).mode & 0o777).toBe(0o444)

  expect(staged.restore()).toBe(true)
  staged.discard()

  expect(fs.readFileSync(path)).toEqual(before)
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
  expect(fs.readdirSync(cwd)).toEqual(['AGENTS.md'])
})

const failing = (code: string) => () => {
  throw Object.assign(new Error(`${code}: injected`), { code })
}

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
  const chmod = spyOn(fs, 'chmodSync').mockImplementation(failing('EPERM'))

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
