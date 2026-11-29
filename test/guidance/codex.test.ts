import { join } from 'node:path'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  guidanceSupport,
  homesSupport,
} from '../support/index.ts'

const { fixture, homeFixture, runner, emptyProfile } = guidanceSupport
const { homeTest } = homesSupport

homeTest(
  'Codex config is inserted at top level and an existing smaller value stays untouched',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const codex = join(home, 'custom-codex')
    const run = runner(cwd, { CODEX_HOME: codex })
    const args = ['--scope', 'user', '--home', home]
    mkdirSync(codex)
    const config = join(codex, 'config.toml')

    const before =
      '# Settings\r\n[profiles.review]\r\nproject_doc_max_bytes = 2048\r\n'

    writeFileSync(config, before)
    expect(run('init', ...args).code).toBe(0)
    expect(existsSync(join(codex, 'AGENTS.md'))).toBe(true)

    expect(readFileSync(config, 'utf8')).toBe(
      'project_doc_max_bytes = 65536\r\n' + before,
    )

    writeFileSync(config, '"project_doc_max_bytes" = 32_768\r\n' + before)
    const preview = run('sync', ...args, '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).not.toContain('Would set')
    expect(run('sync', ...args).code).toBe(0)

    expect(readFileSync(config, 'utf8')).toBe(
      '"project_doc_max_bytes" = 32_768\r\n' + before,
    )

    const doctor = run('doctor', ...args)
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        '~/custom-codex/config.toml',
        'project_doc_max_bytes is 32768',
      ),
    )

    writeFileSync(config, before)

    expect(run('sync', ...args, '--dry-run').stdout).toContain(
      'Would set project_doc_max_bytes = 65536',
    )

    expect(readFileSync(config, 'utf8')).toBe(before)
  },
)

homeTest(
  'Codex config rejects invalid UTF-8, splices valid bytes, and warns on non-integers',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex'])
    mkdirSync(join(home, '.codex'))
    const config = join(home, '.codex/config.toml')
    const run = runner(cwd)
    const invalid = Buffer.from([0x23, 0x20, 0xff, 0x0a])
    writeFileSync(config, invalid)
    const refused = run('sync', ...scope)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('~/.codex/config.toml is not valid UTF-8')
    expect(readFileSync(config)).toEqual(invalid)
    expect(existsSync(join(home, '.codex/AGENTS.md'))).toBe(false)

    const authored =
      '# Café\r\n[profiles.review]\r\nproject_doc_max_bytes = 65536.0\r\n'

    writeFileSync(config, '\uFEFF' + authored)
    expect(run('sync', ...scope).code).toBe(0)

    expect(readFileSync(config, 'utf8')).toBe(
      '\uFEFFproject_doc_max_bytes = 65536\r\n' + authored,
    )

    const valid = run('doctor', ...scope)
    expect(valid.code).toBe(0)
    expect(valid.stdout).toMatch(diagnosticRow('ok', '~/.codex/config.toml'))

    for (const value of ['"65536"', '65536.0', '6.5536e4', '65536.5']) {
      const invalid = `project_doc_max_bytes = ${value}\n`
      writeFileSync(config, invalid)
      expect(run('sync', ...scope).code).toBe(0)
      expect(readFileSync(config, 'utf8')).toBe(invalid)
      const doctor = run('doctor', ...scope)
      expect(doctor.code).toBe(0)

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'warn',
          '~/.codex/config.toml',
          'project_doc_max_bytes must be a nonnegative integer.',
        ),
      )
    }
  },
)
