import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { mock } from 'bun:test'

const home = realpathSync(mkdtempSync(join(os.tmpdir(), 'atlas-test-home-')))

for (const name of [
  'HOME',
  'USERPROFILE',
  'CODEX_HOME',
  'GEMINI_CLI_HOME',
  'COPILOT_HOME',
  'CLAUDE_CONFIG_DIR',
  'XDG_CONFIG_HOME',
]) {
  process.env[name] = home
}

// Bun caches os.homedir() before this preload changes the environment.
const isolatedOs = { ...os, homedir: () => home }
mock.module('node:os', () => ({ ...isolatedOs, default: isolatedOs }))

process.on('exit', () => rmSync(home, { recursive: true, force: true }))
