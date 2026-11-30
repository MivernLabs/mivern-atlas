import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { guidanceSupport } from '../../support/index.ts'

// The release smoke test runs init, add and sync in a project under the
// system temp folder, spelled as TEMP spells it. On a Windows runner that
// spelling holds a short name such as RUNNER~1. The other suites resolve
// their fixtures with realpath, which expands short names, so they never
// write through such a path.
test('init, add and sync write guidance under the temp folder as TEMP spells it', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-temp-path-'))
  const home = join(temporary, 'home')
  const project = join(temporary, 'project')

  try {
    mkdirSync(home)
    mkdirSync(project)

    const run = guidanceSupport.runner(project, {
      HOME: home,
      USERPROFILE: home,
    })

    for (const args of [['init'], ['add', 'react@1.0.0'], ['sync']]) {
      const result = run(...args)

      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
    }

    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toContain(
      '<!-- pack: react@1.0.0 -->',
    )
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
})
