import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { smokeSkill } from './smoke-skill.mjs'

function smoke(binary, version) {
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-release-smoke-'))
  const home = join(temporary, 'home')
  const project = join(temporary, 'project')

  try {
    mkdirSync(home)
    mkdirSync(project)

    function run(args) {
      return execFileSync(binary, args, {
        cwd: project,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
        },
        encoding: 'utf8',
        timeout: 30_000,
      })
    }

    assert.equal(run(['--version', '--home', home]).trim(), version)
    assert.match(run(['--help']), /^Usage  atlas <command> \[options\]$/m)
    run(['init'])
    run(['add', 'react@1.0.0'])
    run(['sync', '--offline'])

    assert.match(
      readFileSync(join(project, 'AGENTS.md'), 'utf8'),
      /<!-- pack: react@1\.0\.0 -->/,
    )

    smokeSkill(project, run)
    assert.doesNotMatch(run(['doctor']), /no atomic no-replace rename/)
    run(['init', '--scope', 'user', '--home', home])
    run(['doctor', '--scope', 'user', '--home', home])

    process.stdout.write(`Atlas ${version} release smoke test passed.\n`)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

const [, , binary, version] = process.argv
smoke(resolve(binary), version)
