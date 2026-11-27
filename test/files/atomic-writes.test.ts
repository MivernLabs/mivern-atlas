import { join } from 'node:path'
import { readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { replaceFile } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = skillsSupport

test('atomic file writes report and preserve unexpected files in their temporary directory', () => {
  const cwd = fixture()
  let temporary: string | undefined

  expect(() =>
    replaceFile(join(cwd, 'guide.md'), 'Guide', () => {
      temporary = join(
        cwd,
        readdirSync(cwd).find((name) => name.startsWith('.atlas-write-'))!,
      )

      writeFileSync(join(temporary, 'keep.txt'), 'Keep this.')
    }),
  ).toThrow('Unexpected entries in temporary write directory')

  expect(readdirSync(temporary!)).toEqual(['keep.txt'])
  expect(readFileSync(join(temporary!, 'keep.txt'), 'utf8')).toBe('Keep this.')
})
