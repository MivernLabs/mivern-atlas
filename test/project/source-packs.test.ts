import {
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { cliSupport } from '../support/index.ts'
import { commandStderr } from '../support/command-stderr.ts'

const { removeFixtures, fixture, run, cli } = cliSupport

afterEach(removeFixtures)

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

  expect(run(cwd, 'update').stdout).toContain(
    `1.0.0 ${terminalSymbols().next} 2.0.0`,
  )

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

test('installs a local descriptor and verifies its existing lock after adding a description', () => {
  const cwd = fixture()
  const pack = join(cwd, 'handbook', 'review')
  mkdirSync(pack, { recursive: true })
  const content = join(pack, 'rules.md')
  writeFileSync(content, '# Use the reviewed flow\n')

  const descriptorPath = join(pack, '1.0.0.json')

  const descriptor = {
    schema: 1,
    name: 'review',
    version: '1.0.0',
    resources: [{ kind: 'instructions', path: 'rules.md' }],
  }

  writeFileSync(descriptorPath, JSON.stringify(descriptor))

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'handbook').code).toBe(0)
  expect(run(cwd, 'add', 'team/review@1.0.0').code).toBe(0)
  expect(run(cwd, 'add', './handbook/review/1.0.0.json').code).toBe(0)
  const lockPath = join(cwd, 'atlas.lock.json')
  const lock = readFileSync(lockPath, 'utf8')

  expect(JSON.parse(lock).packs['team/review']).toMatchObject({
    version: '1.0.0',
    source: 'path:handbook',
  })

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    'Use the reviewed flow',
  )

  expect(readFileSync(join(cwd, '.atlas/cache/.gitignore'), 'utf8')).toBe('*\n')

  writeFileSync(
    descriptorPath,
    JSON.stringify({ ...descriptor, description: 'Review the team workflow' }),
  )

  expect(run(cwd, 'doctor', '--json').code).toBe(0)
  expect(run(cwd, 'sync').code).toBe(0)
  expect(readFileSync(lockPath, 'utf8')).toBe(lock)

  writeFileSync(content, '# Edited behind an existing version\n')
  expect(run(cwd, 'sync').stderr).toContain('changed')
})

test.each(['root', 'frontend'])(
  'locks a GitHub pack for %s and reproduces it without network access',
  (folder) => {
    const cwd = fixture()
    const home = fixture()
    const scoped = folder === 'frontend'
    const sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const preload = join(cwd, 'mock-github.ts')

    writeFileSync(
      preload,
      `
    import { createHash } from "node:crypto";
    globalThis.fetch = async (input, options) => {
      if (options.headers.has("authorization")) throw new Error("Unexpected credentials in fixture request");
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
          env: githubFixtureEnvironment(home, {
            ATLAS_DENY_NETWORK: offline ? '1' : '0',
          }),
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

    expect(commandStderr(added.stderr.toString(), ['add'])).toBe('')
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
  expect(atlas('doctor')).not.toContain(terminalSymbols().fail)
  expect(run(cwd, 'remove', 'team/example').stderr).toContain('is not selected')
})
