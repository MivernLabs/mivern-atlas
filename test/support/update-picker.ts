import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { pickerFixture } from './cli-picker.ts'

export function updateFixture() {
  const project = pickerFixture()
  const { cwd, run } = project
  const notes = join(cwd, 'catalog', 'notes')
  const patch = join(cwd, 'catalog', 'patch')

  mkdirSync(notes, { recursive: true })
  mkdirSync(patch)
  writeFileSync(join(patch, '1.0.0.md'), '# Patch\n')
  writeFileSync(join(patch, '1.0.1.md'), '# Patched\n')
  mkdirSync(join(cwd, 'web'))

  writeFileSync(
    join(notes, '1.0.0.md'),
    '# Notes\n\n## Check\nKeep the old document.\n',
  )

  writeFileSync(
    join(notes, '2.0.0.md'),
    '# Notes\n\n## Check\nReview the new document.\n',
  )

  expect(run('source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run('add', 'team/notes@1.0.0', 'team/patch@1.0.0').code).toBe(0)
  expect(run('add', 'core@1.0.0').code).toBe(0)
  expect(run('add', 'core@1.1.0', '--path', 'web').code).toBe(0)

  return project
}
