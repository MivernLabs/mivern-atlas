import { expect, test } from 'bun:test'
import { AtlasError } from '../../../src/errors/index.ts'
import { publishImportRules } from '../../../src/project/publish/index.ts'

test('keeps the cause and names the rule published before a later write fails', () => {
  const failure = new Error('The second write failed.')

  const rules = ['agents', 'claude'].map((name) => ({
    filename: name + '.md',
    text: 'Use fixtures.\n',
    entry: {
      source: name + '.md',
      destination: '.atlas/rules/' + name + '.md',
      lines: [{ start: 1, end: 1 }],
    },
  }))

  let outcome: unknown

  try {
    publishImportRules(rules, (name) => {
      if (name === 'claude.md') throw failure

      return true
    })
  } catch (error) {
    outcome = error
  }

  expect(outcome).toBeInstanceOf(AtlasError)

  expect(outcome).toMatchObject({
    code: 'import-incomplete',
    cause: failure,
    message: expect.stringContaining('.atlas/rules/agents.md'),
  })
})
