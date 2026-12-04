import { mkdirSync, realpathSync, renameSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { deleteFolderPath } from '../../src/git/index.ts'
import { homesSupport } from '../support/index.ts'

const { directory, test } = homesSupport
const windows = process.platform === 'win32'
const shortTemp = /[~][0-9]+(?:[\\/]|$)/.test(tmpdir())

test.skipIf(!windows)('deleteFolderPath keeps a missing path', () => {
  const parent = directory('atlas-delete-path-')
  const missing = join(parent, 'missing')

  expect(deleteFolderPath(missing)).toBe(missing)
})

test.skipIf(!windows || !shortTemp)(
  'deleteFolderPath corrects a case-only rename under a short path',
  () => {
    const parent = directory('atlas-delete-path-')
    const recorded = join(parent, 'review-check')
    const renamed = join(parent, 'Review-Check')
    mkdirSync(recorded)
    renameSync(recorded, renamed)

    expect(realpathSync.native(parent)).not.toBe(parent)
    expect(deleteFolderPath(recorded)).toBe(renamed)
  },
)

test.skipIf(!windows)(
  'deleteFolderPath leaves a junction to a different parent unchanged',
  () => {
    const parent = directory('atlas-delete-path-')
    const other = directory('atlas-delete-target-')
    const target = join(other, 'Review-Check')
    const junction = join(parent, 'review-check')
    mkdirSync(target)
    symlinkSync(target, junction, 'junction')

    expect(deleteFolderPath(junction)).toBe(junction)
  },
)
