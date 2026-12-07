import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { mock } from 'bun:test'

// Publish tests use this only to resolve the installed Node.js behind a shim.
export const startupHome = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
}

const home = realpathSync(mkdtempSync(join(os.tmpdir(), 'atlas-test-home-')))

process.env.HOME = home
process.env.USERPROFILE = home

for (const name of [
  'CODEX_HOME',
  'GEMINI_CLI_HOME',
  'COPILOT_HOME',
  'CLAUDE_CONFIG_DIR',
  'XDG_CONFIG_HOME',
  'GOOSE_PATH_ROOT',
]) {
  delete process.env[name]
}

// Bun caches os.homedir() before this preload changes the environment.
// This mock covers ESM imports. CommonJS require('os') and require('node:os') keep Bun's lookup.
const isolatedOs = { ...os, homedir: () => home }
mock.module('node:os', () => ({ ...isolatedOs, default: isolatedOs }))

// Bun.spawn and Bun.spawnSync need an explicit env to use this test home.
process.on('exit', () => rmSync(home, { recursive: true, force: true }))
