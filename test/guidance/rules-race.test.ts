import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { readRules } from '../../src/guidance/rules.ts'
import { homesSupport } from '../support/index.ts'

const { directory, test } = homesSupport

const files: { readdirSync(path: string): string[] } = fs as never

test('a rule file removed between listing and lstat counts as absent', () => {
  const rules = directory('atlas-rules-')
  fs.writeFileSync(join(rules, 'a.md'), '# A\n')
  fs.writeFileSync(join(rules, 'b.md'), '# B\n')

  const list = files.readdirSync

  const spy = spyOn(files, 'readdirSync').mockImplementation((path) => {
    const names = list(path)

    if (path === rules) fs.unlinkSync(join(rules, 'a.md'))

    return names
  })

  try {
    expect(readRules(rules, 'rules')).toEqual([
      { file: 'rules/b.md', text: '# B\n' },
    ])

    expect(spy).toHaveBeenCalledWith(rules)
  } finally {
    spy.mockRestore()
  }
})

test('a nested rule folder removed before the scope scan lists it counts as absent', () => {
  const rules = directory('atlas-rules-')
  const project = directory('atlas-project-')
  const nested = join(rules, 'sub')
  fs.mkdirSync(nested)
  fs.writeFileSync(join(rules, 'b.md'), '# B\n')

  const list = files.readdirSync

  const spy = spyOn(files, 'readdirSync').mockImplementation((path) => {
    if (path === nested) fs.rmdirSync(nested)

    return list(path)
  })

  try {
    expect(
      readRules(rules, 'rules', undefined, {
        projectFolder: project,
        nestedScopes: [],
      }),
    ).toEqual([{ file: 'rules/b.md', text: '# B\n' }])

    expect(spy).toHaveBeenCalledWith(nested)
  } finally {
    spy.mockRestore()
  }
})
