import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function smokeSkill(project, run) {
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
