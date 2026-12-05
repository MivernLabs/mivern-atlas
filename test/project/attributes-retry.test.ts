import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { stageFile, writePath } from '../../src/files/index.ts'
import { createProject } from '../../src/project/index.ts'
import { stageAttributes } from '../../src/project/publish/attributes.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true })
})

// A busy replace keeps its second link to .gitattributes between attempts,
// so the check before each attempt accepts that link and no other. Only
// personal scope refuses hard links, so the test uses the profile.
test('the profile attributes check accepts only the staged replace link to .gitattributes', () => {
  const home = mkdtempSync(join(tmpdir(), 'atlas-attributes-retry-'))
  roots.push(home)

  const profile = join(home, '.atlas')
  mkdirSync(profile)
  const path = join(profile, '.gitattributes')
  const current = Buffer.from('*.png binary\n')
  writeFileSync(path, current)

  const context = createProject(home, 'user', home)
  const destination = writePath(context.root, path, true)

  const step = stageAttributes(
    context,
    {
      path,
      destination,
      file: '.gitattributes',
      current,
      value: Buffer.from('*.png binary\n/atlas.json -text\n'),
    },
    (target, change, previous) => stageFile(target, change, previous),
  )

  try {
    const kept = join(profile, 'kept-link')
    linkSync(path, kept)

    expect(() => step.beforePublish(kept)).not.toThrow()

    expect(() => step.beforePublish()).toThrow(
      'because it has multiple hard links',
    )

    const other = join(profile, 'other-link')
    rmSync(kept)
    linkSync(path, other)

    expect(() => step.beforePublish(kept)).toThrow(
      'because it has multiple hard links',
    )
  } finally {
    step.staged.discard()
  }
})
