import { join } from 'node:path'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { renderLine } from '../../src/output/index.ts'
import { pathValue } from '../../src/files/index.ts'
import { deleteAdvice } from '../../src/skills/kept-copy.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const git = Bun.which('git')
const shells = ['/bin/sh', '/bin/bash', '/bin/zsh'].filter(existsSync)

// A user copies the rest of the line after "run:" and pastes it into a
// shell, or the line under it when the command stands on its own line. The
// pasted text deletes the kept folder and nothing else, also next to a
// folder named like the path with a period and a folder named Git.
test.each(shells)(
  'a pasted line of delete advice deletes only the kept folder in %s',
  (shell) => {
    if (!git) return

    const root = directory('atlas-advice-')

    const run = (...args: string[]) =>
      expect(
        Bun.spawnSync([git, ...args], { env: childEnvironment({}), cwd: root })
          .exitCode,
      ).toBe(0)

    const path = join(root, 'skills/test')
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'SKILL.md'), 'Skill.\n')
    run('init', '--quiet')
    run('add', '.')

    run(
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--quiet',
      '--no-gpg-sign',
      '-m',
      'Add skill',
    )

    writeFileSync(join(path, 'notes.md'), 'Mine.\n')
    mkdirSync(join(root, 'skills/test.'))
    mkdirSync(join(root, 'Git'))

    const advice = renderLine(deleteAdvice(pathValue(root), 'project', path))
    const lines = advice.split('\n')
    const at = lines.findIndex((line) => line.includes('run:'))
    const rest = lines[at]!.slice(lines[at]!.indexOf('run:') + 4).trim()
    const pasted = rest || lines[at + 1]!

    Bun.spawnSync([shell, '-c', pasted], {
      env: childEnvironment({}),
      cwd: root,
    })

    expect(existsSync(path)).toBe(false)
    expect(existsSync(join(root, 'skills/test.'))).toBe(true)
    expect(existsSync(join(root, 'Git'))).toBe(true)
  },
)
