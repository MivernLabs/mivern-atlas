import { expect, test } from 'bun:test'
import { bashScript } from '../../../src/cli/completion/scripts/bash.ts'
import { spliceTemplate } from '../../../src/cli/completion/scripts/template.ts'

const bashAnchors = [
  '__atlas_complete() {',
  '    local cur prev words cword',
  '\n}\n\n# Register completion function',
]

const spliceAnchors = ['before', 'after']

for (const [name, anchors, generate] of [
  ['Bash', bashAnchors, bashScript],
  [
    'splice',
    spliceAnchors,
    (template: string) =>
      spliceTemplate(template, 'before', 'after', 'patched'),
  ],
] as const) {
  test(`${name} generation rejects missing and duplicate template anchors`, () => {
    const template = anchors.join('\n')

    expect(() => generate(template)).not.toThrow()

    for (const anchor of anchors) {
      expect(() => generate(template.replace(anchor, ''))).toThrow(
        'Unexpected shell completion template',
      )

      expect(() => generate(`${anchor}\n${template}`)).toThrow(
        'Unexpected shell completion template',
      )
    }
  })
}
