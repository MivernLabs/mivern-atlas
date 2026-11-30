import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { guidanceDigest } from '../../src/lock/index.ts'
import { pickerFixture } from './cli-picker.ts'

export function rulesPickerFixture(heading = 'Example') {
  const project = pickerFixture()
  const { cwd, home, run } = project

  const packs = Object.fromEntries(
    [
      [
        'notes',
        `# Notes\n\n## ${heading}\nRésumé.\n\n## ${heading}\nSecond example.\n`,
      ],
      ['review', '# Review\n\n## Checklist\nReview it.\n'],
    ].map(([name, content]) => {
      for (const root of [cwd, home]) {
        const directory = join(root, 'catalog', name!)

        mkdirSync(directory, { recursive: true })
        writeFileSync(join(directory, '1.0.0.md'), content!)
      }

      return [
        `team/${name}`,
        { version: '1.0.0', sha256: guidanceDigest(content!) },
      ]
    }),
  )

  const disabled = {
    ['team/notes']: ['Gone', { heading, occurrence: 2 }],
  }

  const sources = { team: './catalog' }

  mkdirSync(join(cwd, 'web'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      schema: 2,
      sources,
      packs,
      disabled,
      scopes: { web: { packs } },
    }),
  )

  const profile = join(home, '.atlas', 'atlas.json')

  mkdirSync(join(home, '.atlas'))

  writeFileSync(
    profile,
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      sources,
      packs,
    }),
  )

  expect(run('sync')).toMatchObject({ code: 0 })
  expect(run('sync', '--scope', 'user')).toMatchObject({ code: 0 })

  return { ...project, profile }
}
