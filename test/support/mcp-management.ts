import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect } from 'bun:test'

const cli = join(import.meta.dir, '../../src/main.ts')
const fake = join(import.meta.dir, '../fixtures/fake-mcp-host.mjs')

const hostBins = [
  'claude',
  'codex',
  'gemini',
  'copilot',
  'muse',
  'cline',
  'devin',
] as const

export function mcpFixtures(): () => ReturnType<typeof workspace> {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-mcp-')))
  const windows = process.platform === 'win32'
  const bin = join(fixture, 'bin')

  beforeAll(async () => {
    mkdirSync(bin)

    if (windows) {
      const output = join(fixture, 'fake-mcp-host.exe')

      const result = await Bun.build({
        entrypoints: [fake],
        compile: { outfile: output },
      })

      expect(result.success).toBe(true)

      for (const host of hostBins)
        copyFileSync(output, join(bin, host + '.exe'))
    } else {
      for (const host of hostBins)
        writeFileSync(
          join(bin, host),
          `#!/bin/sh\nATLAS_TEST_MCP_HOST=${host} exec "$ATLAS_TEST_MCP_BUN" "$ATLAS_TEST_MCP_FAKE" "$@"\n`,
          { mode: 0o755 },
        )
    }
  }, 30_000)

  afterAll(() => rmSync(fixture, { recursive: true, force: true }))

  return () => workspace(fixture, bin)
}

export function read(path: string): string {
  return readFileSync(path, 'utf8')
}

export function json(path: string) {
  return JSON.parse(read(path))
}

export function save(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
}

function snapshot(folder: string): [string, string][] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .map((entry): [string, string] => {
      const file = join(entry.parentPath, entry.name)

      return [
        file,
        entry.isFile() ? readFileSync(file).toString('base64') : 'directory',
      ]
    })
    .sort(([a], [b]) => a.localeCompare(b))
}

function workspace(fixture: string, bin: string) {
  const root = mkdtempSync(join(fixture, 'case-'))
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  const callsFile = join(root, 'calls.jsonl')
  const manifest = join(cwd, 'atlas.json')
  const config = join(cwd, '.mcp.json')
  const installs = join(cwd, '.atlas', 'mcp-installs.json')
  mkdirSync(cwd)
  mkdirSync(home)

  const env = {
    SystemRoot: process.env.SystemRoot,
    HOME: home,
    USERPROFILE: home,
    PATH: bin,
    NO_COLOR: '1',
    CI: '1',
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
    GEMINI_CLI_TRUST_WORKSPACE: 'true',
    ATLAS_TEST_MCP_ROOT: root,
    ATLAS_TEST_MCP_BUN: process.execPath,
    ATLAS_TEST_MCP_FAKE: fake,
    ATLAS_TEST_MCP_CALLS: callsFile,
    TOOLS_TOKEN: 'test-secret-value',
  }

  const runAt =
    (directory: string) =>
    (args: string[], patch?: Record<string, string>, preload?: string) => {
      const prefix = preload === undefined ? [] : ['--preload', preload]

      const result = Bun.spawnSync(
        [process.execPath, ...prefix, cli, ...args],
        {
          cwd: directory,
          env: { ...env, ...patch },
        },
      )

      return {
        code: result.exitCode,
        out: result.stdout.toString(),
        err: result.stderr.toString(),
      }
    }

  const run = runAt(cwd)
  const init = run(['init'])
  expect(init.code).toBe(0)
  expect(run(['sync']).code).toBe(0)

  return {
    cwd,
    root,
    bin,
    home,
    manifest,
    config,
    installs,
    run,
    runAt,
    installHomeCli(directory: string) {
      const localBin = join(directory, '.local', 'bin')
      const file = process.platform === 'win32' ? 'claude.exe' : 'claude'
      const installed = join(localBin, file)

      mkdirSync(localBin, { recursive: true })
      copyFileSync(join(bin, file), installed)

      if (process.platform !== 'win32') chmodSync(installed, 0o755)

      return localBin
    },
    calls: () =>
      existsSync(callsFile)
        ? read(callsFile)
            .trim()
            .split('\n')
            .map((row) => JSON.parse(row))
        : [],
    snapshot: () => [...snapshot(cwd), ...snapshot(home)],
  }
}
