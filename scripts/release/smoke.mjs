import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { smokeMcp } from './smoke-mcp.mjs'
import { smokeSkill } from './smoke-skill.mjs'

async function smoke(binary, version) {
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-release-smoke-'))
  const home = join(temporary, 'home')
  const project = join(temporary, 'project')

  try {
    mkdirSync(home)
    mkdirSync(project)

    const options = {
      cwd: project,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: join(home, '.codex'),
        CLAUDE_CONFIG_DIR: home,
        GEMINI_CLI_HOME: home,
        GEMINI_CLI_TRUSTED_FOLDERS_PATH: undefined,
        GEMINI_CLI_SYSTEM_SETTINGS_PATH: undefined,
        GEMINI_CLI_SYSTEM_DEFAULTS_PATH: undefined,
        COPILOT_HOME: join(home, '.copilot'),
        XDG_CONFIG_HOME: join(home, '.config'),
      },
    }

    function run(args) {
      return execFileSync(binary, args, {
        ...options,
        encoding: 'utf8',
        timeout: 30_000,
      })
    }

    assert.equal(run(['--version', '--home', home]).trim(), version)
    assertBytecode(binary, options)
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
    await smokeMcp(binary, version, options)

    const rules = join(project, '.atlas', 'rules')
    mkdirSync(rules, { recursive: true })
    writeFileSync(join(rules, 'smoke.md'), 'Check the compiled diff.\n')

    assert.match(
      run(['sync', '--diff', '--diff-text', '--no-color']),
      /^\+Check the compiled diff\.$/m,
    )

    run(['init', '--scope', 'user', '--home', home])
    run(['doctor', '--scope', 'user', '--home', home])

    process.stdout.write(`Atlas ${version} release smoke test passed.\n`)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

// Bun falls back to parsing the embedded source when it cannot use the
// bytecode, and the binary still works. Its disk cache log is the only signal.
function assertBytecode(binary, options) {
  const result = spawnSync(binary, ['--version'], {
    ...options,
    env: { ...options.env, BUN_JSC_verboseDiskCache: '1' },
    encoding: 'utf8',
    timeout: 30_000,
  })

  assert.equal(result.status, 0)

  assert.match(
    result.stderr,
    /\[Disk Cache\] Cache hit/,
    'The binary parsed its source instead of loading its bytecode.',
  )
}

const [, , binary, version] = process.argv
await smoke(resolve(binary), version)
