import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { guidanceSupport } from '../../support/index.ts'

// The release smoke test runs init, add and sync in a project under the
// system temp folder, as TEMP spells it, which holds a short name such as
// RUNNER~1 on a Windows runner. CI runs that smoke test before bun test,
// so a smoke failure skips the suite. This test runs the same commands
// from source, so bun test fails where the compiled binary fails.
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
