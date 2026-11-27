import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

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
    assert.match(run(['--help']), /Usage: atlas/)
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

function smokeSkill(project, run) {
  const pack = join(project, 'catalog', 'release-check')
  const skill = join(pack, 'skills', 'release-check')

  const installed = join(
    project,
    '.agents',
    'skills',
    'release-check',
    'SKILL.md',
  )

  mkdirSync(skill, { recursive: true })
  run(['source', 'add', 'local', './catalog'])

  for (const version of ['1.0.0', '2.0.0']) {
    const contents = `---\nname: release-check\ndescription: Release smoke test ${version}.\n---\n\nCheck the release binary.\n`

    writeFileSync(join(skill, 'SKILL.md'), contents)

    writeFileSync(
      join(pack, `${version}.json`),
      JSON.stringify({
        schema: 1,
        name: 'release-check',
        version,
        resources: [{ kind: 'skill', path: 'skills/release-check' }],
      }),
    )

    run(['skill', 'add', `local/release-check@${version}`, '--host', 'codex'])
    assert.equal(readFileSync(installed, 'utf8'), contents)
  }
}

const [, , binary, version] = process.argv
smoke(resolve(binary), version)
