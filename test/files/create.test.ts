import { join } from 'node:path'
import { readFileSync, lstatSync, readdirSync } from 'node:fs'
import { expect } from 'bun:test'
import { test } from '../support/homes.ts'
import { fixture } from '../support/guidance.ts'
import { createFile } from '../../src/files/index.ts'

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
