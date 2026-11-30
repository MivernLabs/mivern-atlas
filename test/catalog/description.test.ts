import { expect, test } from 'bun:test'
import { packIntroduction } from '../../src/catalog/index.ts'

test.each(['- One\n- Two', '1. One\n2. Two', '## Rules'])(
  'ends the intro before an adjacent block starting with %s',
  (rules) => {
    expect(packIntroduction(`# Pack\n\nUse this pack:\n${rules}`)).toEqual({
      title: 'Pack',
      description: 'Use this pack:',
      paragraph: 'Use this pack:',
      rules,
    })
  },
)

test('skips opening comments before the title and the intro', () => {
  expect(
    packIntroduction(
      '<!-- note -->\n# Pack\n\n<!-- Internal\nnote -->\n<!-- Another note -->\nRead this first.',
    ),
  ).toEqual({
    title: 'Pack',
    description: 'Read this first.',
    paragraph: 'Read this first.',
    rules: '<!-- note -->\n<!-- Internal\nnote -->\n<!-- Another note -->',
  })

  expect(packIntroduction('# Pack\n\n<!-- No intro -->').description).toBe(
    'Pack',
  )
})

test('keeps opening comments with rules when there is no title', () => {
  expect(
    packIntroduction('<!-- note -->\nRead this first.\n\n## Rules'),
  ).toEqual({
    title: undefined,
    description: 'Read this first.',
    paragraph: 'Read this first.',
    rules: '<!-- note -->\n\n## Rules',
  })
})

test('keeps comments separate when the title follows a comment on the same line', () => {
  expect(packIntroduction('<!-- A --># Pack\n\n<!-- B -->\nIntro').rules).toBe(
    '<!-- A -->\n<!-- B -->',
  )
})
