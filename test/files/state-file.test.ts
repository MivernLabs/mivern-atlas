import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { checkStateReadAccess, readStateBytes } from '../../src/files/index.ts'
import { readRules } from '../../src/guidance/rules.ts'
import { homesSupport } from '../support/index.ts'

const { directory, test } = homesSupport

test('a state file removed before the read counts as absent', () => {
  const path = join(directory('atlas-state-'), 'atlas.lock.json')
  fs.writeFileSync(path, '{}')

  const files: { readFileSync(path: string): Buffer } = fs
  const read = files.readFileSync

  const spy = spyOn(files, 'readFileSync').mockImplementationOnce((file) => {
    expect(file).toBe(path)
    fs.unlinkSync(path)

    return read(file)
  })

  try {
    expect(readStateBytes(path)).toBeUndefined()
    expect(spy).toHaveBeenCalledWith(path)
  } finally {
    spy.mockRestore()
  }

  expect(readStateBytes(path)).toBeUndefined()
})

test('a disk error while reading state still reaches the caller', () => {
  const path = join(directory('atlas-state-'), 'atlas.lock.json')
  fs.writeFileSync(path, '{}')
  const error = Object.assign(new Error('Disk read failed'), { code: 'EIO' })

  const spy = spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
    throw error
  })

  try {
    expect(() => readStateBytes(path)).toThrow(error)
  } finally {
    spy.mockRestore()
  }
})

test.each<[string, (path: string) => unknown, unknown]>([
  ['rules listing', (path: string) => readRules(path, '.atlas/rules'), []],
  [
    'directory access check',
    (path: string) => checkStateReadAccess(path, 'directory'),
    undefined,
  ],
])('a folder removed before %s counts as absent', (_, load, missing) => {
  const path = directory('atlas-state-')
  const files: { readdirSync(path: string): string[] } = fs
  const list = files.readdirSync

  const spy = spyOn(files, 'readdirSync').mockImplementationOnce((folder) => {
    expect(folder).toBe(path)
    fs.rmdirSync(path)

    return list(folder)
  })

  try {
    expect(load(path)).toEqual(missing)
    expect(spy).toHaveBeenCalledWith(path)
  } finally {
    spy.mockRestore()
  }

  expect(load(path)).toEqual(missing)
})
