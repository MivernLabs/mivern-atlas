import { join } from 'node:path'
import { readFileSync, lstatSync, readdirSync } from 'node:fs'
import { expect } from 'bun:test'
import { createFile } from '../../src/files/index.ts'
import { homesSupport, guidanceSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = guidanceSupport

test.each(['EPERM', 'ENOTSUP', 'EXDEV'])(
  'publishes a scaffold exclusively when hard linking fails with %s',
  (code) => {
    const cwd = fixture()
    const path = join(cwd, 'project.md')

    const unsupported = () => {
      throw Object.assign(new Error('Hard link unavailable'), { code })
    }

    expect(createFile(path, '# Project rules\n', unsupported)).toBe(true)
    expect(createFile(path, '# Concurrent content\n', unsupported)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('# Project rules\n')
    expect(lstatSync(path).nlink).toBe(1)
    expect(readdirSync(cwd)).toEqual(['project.md'])
  },
)
