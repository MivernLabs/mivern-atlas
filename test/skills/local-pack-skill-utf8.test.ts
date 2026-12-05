import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { expectNoOutput, fixture, run, success } = skillsSupport

const metadata =
  '---\nname: notes-check\ndescription: Réviser les notes.\n---\n'

const latin1 = Buffer.from(metadata, 'latin1')

function encodingError(path: string): string {
  return `Cannot read ${shownPath(path)}. It is not valid UTF-8. Save it as UTF-8, then rerun the command.`
}

test('skill add and uncached sync name a Latin-1 SKILL.md from a local pack', () => {
  const cwd = fixture()
  const pack = join(cwd, 'catalog/notes')
  const folder = join(pack, 'skills/notes-check')
  const path = join(folder, 'SKILL.md')

  success(cwd, 'init')
  mkdirSync(folder, { recursive: true })

  writeFileSync(
    join(pack, '1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  success(cwd, 'source', 'add', 'team', './catalog')
  writeFileSync(path, latin1)

  for (const request of ['team/notes', 'team/notes@1.0.0']) {
    const add = run(cwd, 'skill', 'add', request, '--host', 'codex')

    expect(add.code).toBe(1)
    expect(add.stderr).toContain(encodingError(path))
    expectNoOutput(add, 'Report this error')
  }

  writeFileSync(path, '\uFEFF' + metadata)
  success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  writeFileSync(path, latin1)
  renameSync(join(cwd, '.atlas/skill-cache'), join(cwd, 'cache-aside'))

  const sync = run(cwd, 'sync')

  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(encodingError(path))
  expectNoOutput(sync, 'Report this error')
})

test('doctor names Latin-1 skill metadata when scanning a host folder', () => {
  const cwd = fixture()
  const folder = join(cwd, '.agents/skills/notes-check')
  const path = join(folder, 'SKILL.md')

  success(cwd, 'init')
  skillsSupport.localSkill(cwd)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  mkdirSync(folder, { recursive: true })
  writeFileSync(path, latin1)

  const doctor = run(cwd, 'doctor', '--json')

  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      file: '.agents/skills/notes-check/SKILL.md',
      message: `Malformed skill metadata. ${encodingError('.agents/skills/notes-check/SKILL.md')}`,
    }),
  )
})

test('skill add names a Latin-1 SKILL.md from GitHub', () => {
  const cwd = fixture()
  const preload = join(cwd, 'github.ts')
  const repo = 'https://github.com/acme/notes'
  const directory = 'skills/notes-check'
  const path = directory + '/SKILL.md'
  const commit = 'a'.repeat(40)

  success(cwd, 'init')

  writeFileSync(
    preload,
    `
    import { createHash } from 'node:crypto'
    globalThis.fetch = async (input) => {
      const { pathname } = new URL(input)
      if (pathname.endsWith('/git/commits/${commit}'))
        return Response.json({ sha: '${commit}' })
      if (pathname.endsWith('/contents/${directory}'))
        return Response.json([{ type: 'file', name: 'SKILL.md', path: '${path}' }])
      if (pathname.endsWith('/contents/${path}')) {
        const bytes = Buffer.from('${latin1.toString('base64')}', 'base64')
        const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex')
        return Response.json({
          type: 'file', path: '${path}', size: bytes.length,
          encoding: 'base64', content: bytes.toString('base64'), sha,
        })
      }
      throw new Error('Unexpected GitHub request ' + pathname)
    }
    `,
  )

  const result = Bun.spawnSync(
    [
      process.execPath,
      '--preload',
      preload,
      skillsSupport.cli,
      'skill',
      'add',
      repo,
      '--path',
      directory,
      '--ref',
      commit,
      '--host',
      'codex',
    ],
    {
      cwd,
      env: githubFixtureEnvironment(fixture()),
    },
  )

  const stderr = result.stderr.toString()

  expect(result.exitCode).toBe(1)

  expect(stderr).toContain(
    encodingError(`${path} in ${repo} at commit ${commit}`),
  )

  expect(stderr).not.toContain('Report this error')
})

test('skill add names the SKILL.md file with invalid YAML front matter', () => {
  const cwd = fixture()
  const folder = skillsSupport.localSkill(cwd)
  const path = join(folder, 'SKILL.md')

  success(cwd, 'init')
  writeFileSync(path, '---\nname: review-check\ndescription: [unclosed\n---\n')

  const result = run(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Cannot read ${shownPath(path)}. Its front matter is not valid YAML (`,
  )

  expect(result.stderr).toContain(
    'Fix the YAML between the --- lines, then rerun the command.',
  )

  expectNoOutput(result, 'Report this error')
})

test('skill add reports a missing folder when a file blocks its path', () => {
  const cwd = fixture()
  const path = join(cwd, 'file/skill')

  success(cwd, 'init')
  writeFileSync(join(cwd, 'file'), '')

  const result = run(cwd, 'skill', 'add', './file/skill', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Skill directory "${shownPath(path)}" must be a real directory.`,
  )

  expectNoOutput(result, 'Report this error')
})

test.skipIf(process.platform === 'win32')(
  'skill add reports a missing folder when a link loop blocks its path',
  () => {
    const cwd = fixture()
    const path = join(cwd, 'loop/skill')

    success(cwd, 'init')
    symlinkSync('loop', join(cwd, 'loop'))

    const result = run(cwd, 'skill', 'add', './loop/skill', '--host', 'codex')

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `Skill directory "${shownPath(path)}" must be a real directory.`,
    )

    expectNoOutput(result, 'Report this error')
  },
)

test.skipIf(process.platform === 'win32')(
  'skill add names a Latin-1 SKILL.md through the catalog link',
  () => {
    const cwd = fixture()
    const pack = join(cwd, 'catalog/notes')
    const folder = join(pack, 'skills/notes-check')

    success(cwd, 'init')
    mkdirSync(folder, { recursive: true })

    writeFileSync(
      join(pack, '1.0.0.json'),
      '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
    )

    success(cwd, 'source', 'add', 'team', './catalog')
    writeFileSync(join(folder, 'SKILL.md'), latin1)
    renameSync(join(cwd, 'catalog'), join(cwd, 'physical-catalog'))
    symlinkSync('physical-catalog', join(cwd, 'catalog'), 'dir')

    const result = run(
      cwd,
      'skill',
      'add',
      'team/notes@1.0.0',
      '--host',
      'codex',
    )

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(encodingError(join(folder, 'SKILL.md')))
    expectNoOutput(result, 'Report this error')
  },
)
