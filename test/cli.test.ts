import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'bun:test'
import { createProject, initProject, addPack } from '../src/project/index.ts'
import { bundledDescriptors } from '../packs/catalog.generated.ts'

const cli = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const projects: string[] = []

function fixture() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-project-')))
  projects.push(cwd)
  return cwd
}

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd })
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

afterEach(() => {
  for (const cwd of projects.splice(0))
    rmSync(cwd, { recursive: true, force: true })
})

test('selects every bundled pack and renders each one in the generated guidance', () => {
  const cwd = fixture()
  // `add` selects the newest bundled version of each pack.
  const latest = new Map<string, string>()
  for (const {
    descriptor: { name, version },
  } of bundledDescriptors) {
    const current = latest.get(name)
    if (current === undefined || Bun.semver.order(version, current) > 0)
      latest.set(name, version)
  }
  expect(run(cwd, 'init').code).toBe(0)
  for (const name of latest.keys()) expect(run(cwd, 'add', name).code).toBe(0)
  const generated = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
  for (const [name, version] of latest)
    expect(generated).toContain(`<!-- pack: ${name}@${version} -->`)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('initializes, adds a pack, and deterministically restores guidance from pins', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react').code).toBe(0)
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  expect(manifest.packs).toEqual({ core: '1.1.0', react: '1.0.0' })
  const target = join(cwd, 'AGENTS.md')
  const generated = readFileSync(target, 'utf8')
  expect(generated).toContain('<!-- pack: react@1.0.0 -->')
  rmSync(target)
  expect(run(cwd, 'doctor', '--json').code).toBe(1)
  expect(run(cwd, 'sync').code).toBe(0)
  expect(readFileSync(target, 'utf8')).toBe(generated)
  expect(run(cwd, 'doctor').code).toBe(0)
  expect(run(cwd, 'update').stdout).toContain(
    'current in the configured sources',
  )
})

test('preserves authored instructions and detects local edits before changing pins', () => {
  const cwd = fixture()
  const authored = join(cwd, 'AGENTS.md')
  const manifest = join(cwd, 'atlas.json')
  writeFileSync(authored, '# Local policy\n')
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(authored, 'utf8')).toStartWith(
    '# Local policy\n\n<!-- atlas:begin',
  )
  expect(run(cwd, 'doctor').code).toBe(0)
  const before = readFileSync(manifest, 'utf8')
  writeFileSync(
    authored,
    readFileSync(authored, 'utf8').replace(
      '<!-- atlas:end -->',
      'A local change.\n<!-- atlas:end -->',
    ),
  )
  expect(run(cwd, 'add', 'react').stderr).toContain(
    'The Atlas section in AGENTS.md was edited.',
  )
  expect(readFileSync(manifest, 'utf8')).toBe(before)
  expect(readFileSync(authored, 'utf8')).toContain('A local change.')
})

test('rejects an unavailable pin without silently downgrading it', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'atlas.json')
  const pinned = '{"schema":1,"packs":{"core":"9.0.0"}}'
  writeFileSync(path, pinned)
  expect(run(cwd, 'sync').stderr).toContain('core@9.0.0 is unavailable')
  expect(run(cwd, 'update').code).toBe(1)
  expect(readFileSync(path, 'utf8')).toBe(pinned)
})

test('rejects a symlink as the Atlas directory', () => {
  const cwd = fixture()
  const destination = fixture()
  symlinkSync(destination, join(cwd, '.atlas'), 'dir')
  const result = run(cwd, 'init')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('.atlas must be a real directory')
  expect(result.stderr).toContain('symlink')
  expect(readdirSync(destination)).toEqual([])
  expect(existsSync(join(cwd, 'AGENTS.md'))).toBe(false)
})

test('accepts CRLF conversion of managed guidance', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'AGENTS.md')
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('\n', '\r\n'))
  expect(run(cwd, 'doctor').code).toBe(0)
  expect(run(cwd, 'add', 'react').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toContain('<!-- pack: react@1.0.0 -->')
})

test('refuses an unsupported manifest field without stripping it', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'atlas.json')
  const manifest = '{"schema":1,"packs":{"core":"1.0.0"},"localNote":"keep"}'
  writeFileSync(path, manifest)
  const result = run(cwd, 'add', 'react')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('localNote')
  expect(readFileSync(path, 'utf8')).toBe(manifest)
})

test('supports contextual help and distinguishes usage errors', () => {
  const cwd = fixture()
  const help = run(cwd, 'add', '--help')
  expect(help.code).toBe(0)
  expect(help.stdout).toContain('atlas add <pack>')
  const missing = run(cwd, 'add')
  expect(missing.code).toBe(2)
  expect(missing.stderr).toContain('atlas add <pack>')
  expect(run(cwd, '--json').code).toBe(2)
})

test('doctor preserves structured output for broken project paths', () => {
  const cwd = fixture()
  writeFileSync(join(cwd, '.atlas'), 'not a directory')
  mkdirSync(join(cwd, 'AGENTS.md'))
  const result = run(cwd, 'doctor', '--json')
  expect(result.code).toBe(1)
  expect(result.stderr).toBe('')
  const diagnostics = JSON.parse(result.stdout)
  expect(
    diagnostics.map(({ ok, file }: { ok: boolean; file: string }) => ({
      ok,
      file,
    })),
  ).toEqual([
    { ok: false, file: '.atlas' },
    { ok: false, file: 'AGENTS.md' },
    { ok: false, file: 'CLAUDE.md' },
  ])
})

test('supports the legacy manifest and preserves pins after moving it to the root', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const root = join(cwd, 'atlas.json')
  const legacy = join(cwd, '.atlas/atlas.json')
  renameSync(root, legacy)
  expect(run(cwd, 'add', 'react').code).toBe(0)
  const pins = readFileSync(legacy, 'utf8')
  expect(JSON.parse(pins).packs.react).toBe('1.0.0')
  expect(run(cwd, 'doctor').stdout).toContain(
    'move this file to root atlas.json',
  )
  renameSync(legacy, root)
  expect(run(cwd, 'sync').code).toBe(0)
  expect(readFileSync(root, 'utf8')).toBe(pins)
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    'the packs pinned in atlas.json.',
  )
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('refuses to choose between root and legacy manifests', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const root = join(cwd, 'atlas.json')
  const legacy = join(cwd, '.atlas/atlas.json')
  const rootBefore = readFileSync(root, 'utf8')
  const legacyBefore = '{"schema":1,"packs":{"react":"1.0.0"}}'
  writeFileSync(legacy, legacyBefore)
  expect(run(cwd, 'add', 'react').stderr).toContain(
    'Both atlas.json and .atlas/atlas.json exist',
  )
  expect(run(cwd, 'doctor', '--json').code).toBe(1)
  expect(readFileSync(root, 'utf8')).toBe(rootBefore)
  expect(readFileSync(legacy, 'utf8')).toBe(legacyBefore)
})

test('two projects share a local catalog with independent pins and authored instructions', () => {
  const workspace = fixture()
  const pack = join(workspace, 'handbook', 'review')
  mkdirSync(pack, { recursive: true })
  writeFileSync(join(pack, '1.0.0.md'), '# Review v1\n')
  function initProject(name: string) {
    const cwd = join(workspace, name)
    mkdirSync(cwd)
    const authored = `# ${name}\n`
    writeFileSync(join(cwd, 'AGENTS.md'), authored)
    expect(run(cwd, 'init').code).toBe(0)
    const manifest = join(cwd, 'atlas.json')
    const config = JSON.parse(readFileSync(manifest, 'utf8'))
    writeFileSync(
      manifest,
      JSON.stringify({ ...config, sources: { team: '../handbook' } }),
    )
    expect(run(cwd, 'add', 'team/review').code).toBe(0)
    return { cwd, authored, manifest }
  }
  const first = initProject('first')
  const second = initProject('second')
  writeFileSync(join(pack, '2.0.0.md'), '# Review v2\n')
  expect(run(first.cwd, 'update').code).toBe(0)
  expect(run(second.cwd, 'sync').code).toBe(0)

  for (const [project, version] of [
    [first, '2.0.0'],
    [second, '1.0.0'],
  ] as const) {
    const config = JSON.parse(readFileSync(project.manifest, 'utf8'))
    expect(config.packs['team/review']).toMatchObject({
      version,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(readFileSync(join(project.cwd, 'AGENTS.md'), 'utf8')).toContain(
      `team/review@${version}`,
    )
    expect(readFileSync(join(project.cwd, 'AGENTS.md'), 'utf8')).toStartWith(
      project.authored + '\n<!-- atlas:begin',
    )
    expect(run(project.cwd, 'doctor', '--json').code).toBe(0)
  }

  const previous = readFileSync(second.manifest, 'utf8')
  writeFileSync(join(pack, '1.0.0.md'), '# Changed under the same version\n')
  expect(run(second.cwd, 'update').stderr).toContain(
    'team/review@1.0.0 changed',
  )
  expect(run(second.cwd, 'sync').code).toBe(1)
  expect(readFileSync(second.manifest, 'utf8')).toBe(previous)
  expect(run(first.cwd, 'doctor').code).toBe(0)
})

test('doctor explains lock recovery and distinguishes edited output from stale output', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const lock = join(cwd, '.atlas/.write-lock')
  mkdirSync(lock)
  const blocked = run(cwd, 'doctor', '--json')
  expect(blocked.code).toBe(1)
  expect(blocked.stdout).toContain('confirm no Atlas process is writing')
  rmSync(lock, { recursive: true })
  const guidance = join(cwd, 'AGENTS.md')
  writeFileSync(
    guidance,
    readFileSync(guidance, 'utf8').replace(
      '<!-- atlas:end -->',
      '# Authored changes\n<!-- atlas:end -->',
    ),
  )
  const edited = run(cwd, 'doctor')
  expect(edited.code).toBe(1)
  expect(edited.stdout).toContain('Move those edits into .atlas/rules/*.md')
})

test('resolves symlinked local pack directories and version files while checking pins', () => {
  const cwd = fixture()
  const handbook = join(cwd, 'handbook')
  const content = join(cwd, 'content')
  mkdirSync(handbook)
  mkdirSync(content)
  writeFileSync(join(content, '1.0.0.md'), '# First\n')
  symlinkSync(content, join(handbook, 'review'), 'dir')
  expect(run(cwd, 'init').code).toBe(0)
  const manifest = join(cwd, 'atlas.json')
  writeFileSync(
    manifest,
    JSON.stringify({ schema: 1, sources: { team: 'handbook' }, packs: {} }),
  )
  expect(run(cwd, 'add', 'team/review').code).toBe(0)
  const next = join(cwd, 'next.md')
  writeFileSync(next, '# Second\n')
  symlinkSync(next, join(content, '2.0.0.md'), 'file')
  expect(run(cwd, 'update').stdout).toContain('1.0.0 → 2.0.0')
  expect(run(cwd, 'sync').code).toBe(0)
  writeFileSync(next, '# Edited\n')
  expect(run(cwd, 'sync').stderr).toContain('team/review@2.0.0 changed')

  const config = JSON.parse(readFileSync(manifest, 'utf8'))
  writeFileSync(
    manifest,
    JSON.stringify({ ...config, sources: { team: 'next.md' } }),
  )
  const diagnosis = run(cwd, 'doctor', '--json')
  expect(diagnosis.code).toBe(1)
  expect(diagnosis.stdout).toContain('Check sources.team')
  expect(diagnosis.stdout).not.toContain('ENOTDIR')
  expect(diagnosis.stdout).not.toContain(cwd)
})

test('locks bundled exact versions and restores a missing lock without advancing the pins', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react@1.0.0').code).toBe(0)
  const path = join(cwd, 'atlas.lock.json')
  const lock = readFileSync(path, 'utf8')
  expect(JSON.parse(lock).packs.react).toMatchObject({
    version: '1.0.0',
    source: 'atlas',
  })
  rmSync(path)
  expect(run(cwd, 'doctor', '--json').code).toBe(1)
  expect(run(cwd, 'sync', '--offline').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe(lock)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('init adds the Claude bridge to existing projects and preserves authored Claude instructions', () => {
  const cwd = fixture()
  const path = join(cwd, 'CLAUDE.md')
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('@AGENTS.md\n')
  rmSync(path)
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('@AGENTS.md\n')
  writeFileSync(path, '# Local Claude instructions\n')
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('# Local Claude instructions\n')
  rmSync(path)
  mkdirSync(join(cwd, '.claude'))
  writeFileSync(
    join(cwd, '.claude/CLAUDE.md'),
    '# Existing Claude project rules\n',
  )
  expect(run(cwd, 'init').code).toBe(0)
  expect(() => readFileSync(path)).toThrow()
})

test('installs a local descriptor directly or through its named source', () => {
  const cwd = fixture()
  const pack = join(cwd, 'handbook', 'review')
  mkdirSync(pack, { recursive: true })
  const content = join(pack, 'rules.md')
  writeFileSync(content, '# Use the reviewed flow\n')
  writeFileSync(
    join(pack, '1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    }),
  )
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'handbook').code).toBe(0)
  expect(run(cwd, 'add', 'team/review@1.0.0').code).toBe(0)
  expect(run(cwd, 'add', './handbook/review/1.0.0.json').code).toBe(0)
  const lock = JSON.parse(readFileSync(join(cwd, 'atlas.lock.json'), 'utf8'))
  expect(lock.packs['team/review']).toMatchObject({
    version: '1.0.0',
    source: 'path:handbook',
  })
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    'Use the reviewed flow',
  )
  expect(readFileSync(join(cwd, '.atlas/cache/.gitignore'), 'utf8')).toBe('*\n')
  writeFileSync(content, '# Edited behind an existing version\n')
  expect(run(cwd, 'sync').stderr).toContain('changed')
})

test.each(['root', 'frontend'])(
  'locks a GitHub pack for %s and reproduces it without network access',
  (folder) => {
    const cwd = fixture()
    const scoped = folder === 'frontend'
    const sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const preload = join(cwd, 'mock-github.ts')
    writeFileSync(
      preload,
      `
    import { createHash } from "node:crypto";
    globalThis.fetch = async (input) => {
      if (process.env.ATLAS_DENY_NETWORK === "1") throw new Error("Unexpected network access");
      const url = new URL(String(input));
      const base = "/repos/example/handbook";
      const commit = "${sha}";
      if (url.origin !== "https://api.github.com") throw new Error("Unexpected origin");
      if (url.pathname === base + "/git/ref/heads/main") {
        return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: commit } });
      }
      const prefix = base + "/contents/";
      if (!url.pathname.startsWith(prefix) || url.searchParams.get("ref") !== commit) {
        throw new Error("Expected an exact commit on pack reads");
      }
      const path = url.pathname.slice(prefix.length);
      const body = path === "packs/review/1.0.0.json"
        ? JSON.stringify({ schema: 1, name: "review", version: "1.0.0", resources: [{ kind: "instructions", path: "rules.md" }] })
        : path === "packs/review/rules.md" ? "# Review from the pinned commit" : undefined;
      if (body === undefined) throw new Error("Unexpected path");
      const bytes = Buffer.from(body);
      const blob = createHash("sha1").update("blob " + bytes.length + "\\0").update(bytes).digest("hex");
      return Response.json({ type: "file", path, size: bytes.length, sha: blob, encoding: "base64", content: bytes.toString("base64") });
    };
  `,
    )
    function github(offline: boolean, ...args: string[]) {
      return Bun.spawnSync(
        [process.execPath, '--preload', preload, cli, ...args],
        {
          cwd,
          env: { ...process.env, ATLAS_DENY_NETWORK: offline ? '1' : '0' },
        },
      )
    }
    expect(run(cwd, 'init').code).toBe(0)
    expect(
      github(
        false,
        'source',
        'add',
        'team',
        'example/handbook',
        '--ref',
        'refs/heads/main',
        '--path',
        'packs',
      ).exitCode,
    ).toBe(0)
    if (scoped) mkdirSync(join(cwd, 'frontend'))
    const added = github(
      false,
      'add',
      'team/review@1.0.0',
      ...(scoped ? ['--path', 'frontend'] : []),
    )
    expect(added.stderr.toString()).toBe('')
    expect(added.exitCode).toBe(0)
    const target = join(cwd, scoped ? 'frontend/AGENTS.md' : 'AGENTS.md')
    const packSection =
      '<!-- pack: team/review@1.0.0 -->\n\n# Review from the pinned commit\n<!-- atlas:end -->\n'
    expect(readFileSync(target, 'utf8')).toEndWith(packSection)
    const lock = JSON.parse(readFileSync(join(cwd, 'atlas.lock.json'), 'utf8'))
    const packs = scoped ? lock.scopes.frontend.packs : lock.packs
    expect(packs['team/review']).toEqual({
      version: '1.0.0',
      source: 'github:example/handbook:packs',
      commit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      sha256:
        'd3f0be9d0d1d7d2f9b3e9c39388b0a53da6649bb0ca65298077a8fbdd81843bf',
    })
    rmSync(target)
    expect(github(true, 'sync', '--offline').exitCode).toBe(0)
    expect(readFileSync(target, 'utf8')).toEndWith(packSection)
    expect(github(true, 'doctor', '--json').exitCode).toBe(0)
    rmSync(join(cwd, '.atlas/cache'), { recursive: true })
    const cold = github(true, 'sync', '--offline')
    expect(cold.exitCode).toBe(1)
    expect(cold.stderr.toString()).toContain('No verified cached copy')
  },
)

test.each(['project', 'user'] as const)(
  'refuses a %s state symlink introduced before guidance publication',
  async (scope) => {
    const cwd = fixture()
    const root = scope === 'project' ? cwd : fixture()
    const elsewhere = fixture()
    if (scope === 'user') mkdirSync(join(root, '.codex'))
    const original = createProject(cwd, scope, root)
    await initProject(original)
    const directory = join(root, '.atlas')
    const guide = join(
      root,
      scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md',
    )
    const bytes = readFileSync(guide)
    const project = createProject(cwd, scope, root, () => {
      renameSync(directory, join(root, '.saved-atlas'))
      symlinkSync(elsewhere, directory, 'dir')
    })
    await expect(addPack(project, 'react')).rejects.toThrow(
      'must be a real directory',
    )
    expect(readFileSync(guide)).toEqual(bytes)
    expect(readdirSync(elsewhere)).toEqual([])
  },
)

test('remove retires pack pins and cache only after the last root or scope selection', () => {
  const cwd = fixture()
  const atlas = (...args: string[]) => {
    const result = run(cwd, ...args)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    return result.stdout
  }
  atlas('init')
  mkdirSync(join(cwd, 'web'))
  mkdirSync(join(cwd, 'catalog/example'), { recursive: true })
  writeFileSync(join(cwd, 'catalog/example/1.0.0.md'), '# Example to remove\n')
  atlas('source', 'add', 'team', './catalog')
  atlas('add', 'team/example')
  atlas('add', 'team/example', '--path', 'web')
  const root = join(cwd, 'AGENTS.md')
  const scoped = join(cwd, 'web/AGENTS.md')
  const state = (file: string) =>
    JSON.parse(readFileSync(join(cwd, file), 'utf8'))
  const lock = 'atlas.lock.json'
  const manifest = 'atlas.json'
  const cache = join(
    cwd,
    '.atlas/cache',
    state(lock).packs['team/example'].sha256 + '.md',
  )

  expect(atlas('remove', 'team/example')).toContain('Removed team/example')
  expect(state(manifest).packs['team/example']).toBeUndefined()
  expect(state(lock).packs['team/example']).toBeUndefined()
  expect(readFileSync(root, 'utf8')).not.toContain('Example to remove')
  expect(readFileSync(scoped, 'utf8')).toContain('Example to remove')
  expect(existsSync(cache)).toBe(true)

  expect(atlas('remove', 'team/example', '--path', 'web')).toContain(
    'Removed team/example from web',
  )
  expect(state(manifest).scopes.web.packs).toEqual({})
  expect(state(lock).scopes.web.packs).toEqual({})
  expect(readFileSync(scoped, 'utf8')).not.toContain('Example to remove')
  expect(existsSync(cache)).toBe(false)
  expect(atlas('doctor')).not.toContain('FAIL')
  expect(run(cwd, 'remove', 'team/example').stderr).toContain('is not selected')
})
