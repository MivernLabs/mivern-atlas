import { strict as assert } from 'node:assert'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { version } from '../package.json'
import { removeTemporaryFolder } from './release/temporary-folder.mjs'

const temporary = mkdtempSync(join(tmpdir(), 'atlas-binary-'))

try {
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const binary = join(temporary, `mivern-atlas${suffix}`)
  const project = join(temporary, 'project')
  mkdirSync(project)
  const artifact = join(import.meta.dir, '..', 'dist', `atlas${suffix}`)

  if (!existsSync(artifact))
    throw new Error('Missing compiled Atlas binary. Run bun run build first.')

  copyFileSync(artifact, binary)

  function run(...args: string[]) {
    const result = Bun.spawnSync([binary, ...args], {
      cwd: project,
      env: { ...process.env, PATH: '' },
    })

    return result
  }

  function success(...args: string[]) {
    const result = run(...args)
    const outcome = result.signalCode ?? `exit ${result.exitCode}`

    assert.equal(
      result.exitCode,
      0,
      `Atlas ${args.join(' ')} failed (${outcome}): ${result.stderr.toString()}`,
    )

    return result.stdout.toString()
  }

  assert.equal(success('--version').trim(), version)
  assert.match(success('add', '--help'), /atlas add team\/review/)
  success('init')
  assert.equal(readFileSync(join(project, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n')
  success('add', 'react@1.0.0')
  mkdirSync(join(project, 'control-plane'))
  success('add', 'rails@1.0.0', '--path', 'control-plane')

  assert.match(
    success('scope', 'list'),
    /^control-plane\n  Packs: rails@1\.0\.0\n  Rules: none$/m,
  )

  const pack = join(temporary, 'handbook', 'review')
  mkdirSync(pack, { recursive: true })
  writeFileSync(join(pack, '1.0.0.md'), '# Review guidance\n')
  const manifestPath = join(project, 'atlas.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

  writeFileSync(
    manifestPath,
    JSON.stringify({ ...manifest, sources: { team: '../handbook' } }),
  )

  success('add', 'team/review')
  success('sync')
  success('update')
  const diagnostics = JSON.parse(success('doctor', '--json'))

  assert.ok(
    diagnostics.length > 0 &&
      diagnostics.every((item: { ok: boolean }) => item.ok),
  )

  const rootGuidance = readFileSync(join(project, 'AGENTS.md'), 'utf8')
  assert.match(rootGuidance, /react@1\.0\.0/)

  assert.ok(
    rootGuidance.includes(
      'Before editing files under `control-plane/`, read `control-plane/AGENTS.md`.',
    ),
  )

  assert.match(
    readFileSync(join(project, 'control-plane', 'AGENTS.md'), 'utf8'),
    /<!-- pack: rails@1\.1\.0 -->/,
  )

  assert.equal(
    readFileSync(join(project, 'control-plane', 'CLAUDE.md'), 'utf8'),
    '<!-- Atlas scope bridge -->\n@AGENTS.md\n',
  )

  success('skill', 'add', 'react@1.0.0')

  for (const host of ['.agents', '.claude', '.kiro']) {
    const installed = join(project, host, 'skills', 'remote-data-ownership')

    assert.match(
      readFileSync(join(installed, 'SKILL.md'), 'utf8'),
      /name: remote-data-ownership/,
    )

    assert.match(
      readFileSync(join(installed, 'references', 'pagination.md'), 'utf8'),
      /cancelRefetch: false/,
    )
  }

  rmSync(join(project, '.claude', 'skills', 'remote-data-ownership'), {
    recursive: true,
  })

  assert.match(success('sync', '--offline', '--dry-run'), /install:/)
  success('sync', '--offline')

  assert.match(
    readFileSync(
      join(project, '.claude', 'skills', 'remote-data-ownership', 'SKILL.md'),
      'utf8',
    ),
    /name: remote-data-ownership/,
  )

  assert.match(
    readFileSync(join(project, 'AGENTS.md'), 'utf8'),
    /team\/review@1\.0\.0/,
  )

  const home = join(temporary, 'home')
  mkdirSync(join(home, '.codex'), { recursive: true })
  const user = ['--scope', 'user', '--home', home]
  success('init', ...user)

  assert.deepEqual(
    JSON.parse(readFileSync(join(home, '.atlas', 'atlas.json'), 'utf8')).packs,
    {},
  )

  assert.doesNotMatch(
    readFileSync(join(home, '.codex', 'AGENTS.md'), 'utf8'),
    /<!-- pack:/,
  )

  assert.match(
    readFileSync(join(home, '.codex', 'config.toml'), 'utf8'),
    /^project_doc_max_bytes = 65536/m,
  )

  assert.match(success('hosts', ...user, '--json'), /"id": "codex"/)
  success('doctor', ...user)
  success('remove', 'react')

  assert.doesNotMatch(
    readFileSync(join(project, 'AGENTS.md'), 'utf8'),
    /<!-- pack: react@/,
  )

  writeFileSync(join(pack, '1.0.0.md'), '# Unexpected edit\n')
  const changed = run('doctor', '--json')
  assert.equal(changed.exitCode, 1)
  assert.match(changed.stdout.toString(), /team\/review@1\.0\.0 changed/)
  console.log('Standalone Atlas smoke test passed.')
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  removeTemporaryFolder(temporary, { windows: process.platform === 'win32' })
}
