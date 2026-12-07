import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, test } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { latestBundledPacks } from '../../src/catalog/index.ts'

const packs = join(import.meta.dir, '../../packs')

function markdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)

    if (entry.isDirectory()) return markdownFiles(path)

    return entry.name.endsWith('.md') ? [path] : []
  })
}

// Packs render into project AGENTS.md files, and projects often run `git diff --check` on them.
test('bundled pack and skill Markdown has no trailing whitespace', () => {
  const offending = markdownFiles(packs).flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        /[ \t]+$/.test(line) ? [`${relative(packs, file)}:${index + 1}`] : [],
      ),
  )

  expect(offending).toEqual([])
})

test('every latest bundled pack has a descriptor description', () => {
  const missing = latestBundledPacks()
    .filter(({ description }) => description === undefined)
    .map(({ name, version }) => `${name}@${version}`)

  expect(missing).toEqual([])
})

function latestPackMarkdown(): string[] {
  return readdirSync(packs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) => {
      const versions = readdirSync(join(packs, name))
        .filter((file) => file.endsWith('.json'))
        .map((file) => file.slice(0, -5))

      const latest = versions.sort((a, b) => Bun.semver.order(b, a))[0]

      return latest === undefined ? [] : [join(packs, name, `${latest}.md`)]
    })
}

// Ruff formats Python code blocks in Markdown, so projects that run `ruff format --check` reject unformatted examples.
// Released versions stay frozen because locks pin their digests; fix an example in a new version.
test('Python examples in the latest pack versions pass ruff format', () => {
  const offending = latestPackMarkdown()
    .filter((file) => readFileSync(file, 'utf8').includes('```python'))
    .flatMap((file) => {
      const result = Bun.spawnSync(
        [
          'uvx',
          '--from',
          'ruff==0.17.2',
          'ruff',
          'format',
          '--check',
          '--diff',
          file,
        ],
        { env: childEnvironment({}) },
      )

      if (result.exitCode === 0) return []

      return [
        `${relative(packs, file)}\n${result.stdout.toString()}${result.stderr.toString()}`,
      ]
    })

  expect(offending).toEqual([])
}, 120_000)
