import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { directory, homeDirectory, homeTest } from './support/homes.ts'

const cli = join(import.meta.dir, '../src/main.ts')
const homeCommit = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const localSkill =
  '---\nname: local-review\ndescription: Local fixture.\n---\n\nLocal skill body.\n'
const remoteSkill =
  '---\nname: remote-review\ndescription: GitHub fixture.\n---\n\nRemote skill body.\n'
const guide = '# Remote pack from the pinned commit\n'

function fixture() {
  return directory('atlas-personal-test-')
}

function homeFixture() {
  return homeDirectory('atlas-personal-test-home-')
}

function put(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function runner(cwd: string, home: string, preload?: string) {
  return (args: string[], denyNetwork = false) => {
    const result = Bun.spawnSync(
      [
        process.execPath,
        ...(preload ? ['--preload', preload] : []),
        cli,
        ...args,
        '--scope',
        'user',
        '--home',
        home,
      ],
      {
        cwd,
        env: {
          ...process.env,
          PATH: '',
          CODEX_HOME: '',
          COPILOT_HOME: '',
          ATLAS_DENY_NETWORK: denyNetwork ? '1' : '0',
        },
      },
    )
    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }
}

function githubMock(directory: string) {
  const script = join(directory, 'mock-github.ts')
  put(
    script,
    `
    import { createHash } from "node:crypto";
    const commit = ${JSON.stringify(homeCommit)};
    const base = "/repos/example/home-profile";
    const files = ${JSON.stringify({
      'packs/remote/1.0.0.json': JSON.stringify({
        schema: 1,
        name: 'remote',
        version: '1.0.0',
        resources: [{ kind: 'instructions', path: 'rules.md' }],
      }),
      'packs/remote/rules.md': guide,
      'skills/remote-review/SKILL.md': remoteSkill,
    })};
    globalThis.fetch = async (input) => {
      if (process.env.ATLAS_DENY_NETWORK === "1") throw new Error("Unexpected network access");
      const url = new URL(String(input));
      if (url.origin !== "https://api.github.com") throw new Error("Unexpected origin");
      if (url.pathname === base + "/git/ref/heads/main") {
        return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: commit } });
      }
      if (url.pathname === base + "/git/commits/" + commit) return Response.json({ sha: commit });
      const prefix = base + "/contents/";
      if (!url.pathname.startsWith(prefix) || url.searchParams.get("ref") !== commit) {
        throw new Error("Expected an exact commit");
      }
      const path = url.pathname.slice(prefix.length);
      const child = Object.keys(files).find(file => file.startsWith(path + "/"));
      if (child) return Response.json([{ type: "file", name: child.split("/").at(-1), path: child }]);
      if (!Object.hasOwn(files, path)) throw new Error("Unexpected path " + path);
      const bytes = Buffer.from(files[path]);
      const sha = createHash("sha1").update("blob " + bytes.length + "\\0").update(bytes).digest("hex");
      return Response.json({ type: "file", path, size: bytes.length, sha, encoding: "base64", content: bytes.toString("base64") });
    };
  `,
  )
  return script
}

homeTest(
  'clones a personal profile through Git with new host detection and restores cached packs offline',
  () => {
    const cwd = fixture()
    const homeA = join(homeFixture(), 'old-home')
    const homeB = join(homeFixture(), 'new-home')
    const profileA = join(homeA, '.atlas')
    const profileB = join(homeB, '.atlas')
    mkdirSync(join(homeA, '.codex'), { recursive: true })
    mkdirSync(join(homeA, '.kiro'))
    mkdirSync(join(homeB, '.claude'), { recursive: true })
    const preload = githubMock(fixture())
    const run = runner(cwd, homeA, preload)
    const projectBefore = readdirSync(cwd)
    const success = (args: string[], offline = false) => {
      const result = run(args, offline)
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      return result.stdout
    }

    put(join(profileA, '.gitignore'), '# Handwritten rule\n/custom-local\n')
    success(['init'])
    put(join(profileA, 'rules/personal.md'), '# Personal guidance from Git\n')
    const catalog = join(profileA, 'packs')
    put(
      join(catalog, 'local/1.0.0.json'),
      JSON.stringify({
        schema: 1,
        name: 'local',
        version: '1.0.0',
        resources: [
          { kind: 'instructions', path: 'notes.md' },
          { kind: 'skill', path: 'skills/local-review' },
        ],
      }),
    )
    put(join(catalog, 'local/notes.md'), '# Local guidance from Git\n')
    put(join(catalog, 'local/skills/local-review/SKILL.md'), localSkill)
    success(['source', 'add', 'mine', catalog])
    success([
      'source',
      'add',
      'team',
      'https://github.com/example/home-profile',
      '--ref',
      'refs/heads/main',
      '--path',
      'packs',
    ])
    expect(json(join(profileA, 'atlas.json')).sources).toEqual({
      mine: '.atlas/packs',
      team: { repo: 'example/home-profile', ref: homeCommit, path: 'packs' },
    })
    success(['add', 'mine/local@1.0.0'])
    success(['add', 'team/remote@1.0.0'])
    success(['skill', 'add', 'mine/local@1.0.0'])
    success([
      'skill',
      'add',
      'https://github.com/example/home-profile',
      '--ref',
      homeCommit,
      '--path',
      'skills/remote-review',
    ])
    expect(readdirSync(cwd)).toEqual(projectBefore)
    expect(
      readFileSync(join(homeA, '.agents/skills/local-review/SKILL.md'), 'utf8'),
    ).toBe(localSkill)
    expect(
      readFileSync(join(homeA, '.kiro/skills/remote-review/SKILL.md'), 'utf8'),
    ).toBe(remoteSkill)
    const guidanceA = join(homeA, '.codex/AGENTS.md')
    rmSync(guidanceA)
    success(['sync', '--offline'], true)
    expect(readFileSync(guidanceA, 'utf8')).toContain(guide)
    expect(readdirSync(cwd)).toEqual(projectBefore)

    const git = (args: string[]) => {
      const result = Bun.spawnSync(['git', ...args], {
        cwd: profileA,
        env: {
          ...process.env,
          HOME: homeA,
          XDG_CONFIG_HOME: homeA,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '',
        },
      })
      expect(result.stderr.toString()).toBe('')
      expect(result.exitCode).toBe(0)
      return result.stdout.toString()
    }
    git(['init', '--quiet'])
    const tracked = git([
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
    ])
      .split('\0')
      .filter(Boolean)
    expect(tracked).toEqual([
      '.gitignore',
      'atlas.json',
      'atlas.lock.json',
      'atlas.skills.json',
      'atlas.skills.lock.json',
      'packs/local/1.0.0.json',
      'packs/local/notes.md',
      'packs/local/skills/local-review/SKILL.md',
      'rules/personal.md',
    ])
    for (const file of tracked) {
      expect(readFileSync(join(profileA, file), 'utf8')).not.toContain(homeA)
      mkdirSync(dirname(join(profileB, file)), { recursive: true })
      copyFileSync(join(profileA, file), join(profileB, file))
    }
    expect(readFileSync(join(profileB, '.gitignore'), 'utf8')).toStartWith(
      '# Handwritten rule\n/custom-local\n',
    )

    // Earlier profiles stored the detected hosts as a fixed-looking array.
    const legacySelections = join(profileB, 'atlas.skills.json')
    const legacy = json(legacySelections)
    legacy.skills['local-review'].hosts = ['codex', 'kiro']
    put(legacySelections, JSON.stringify(legacy))

    const clone = runner(cwd, homeB, preload)
    const restored = clone(['sync'])
    expect(restored.stderr).toBe('')
    expect(restored.code).toBe(0)
    const guidanceB = readFileSync(join(homeB, '.claude/CLAUDE.md'), 'utf8')
    for (const text of [
      '# Personal guidance from Git',
      '# Local guidance from Git',
      guide,
    ])
      expect(guidanceB).toContain(text)
    expect(
      readFileSync(join(homeB, '.claude/skills/local-review/SKILL.md'), 'utf8'),
    ).toBe(localSkill)
    expect(
      readFileSync(
        join(homeB, '.claude/skills/remote-review/SKILL.md'),
        'utf8',
      ),
    ).toBe(remoteSkill)
    expect(existsSync(join(homeB, '.codex'))).toBe(false)
    expect(existsSync(join(homeB, '.kiro'))).toBe(false)
    const doctor = clone(['doctor', '--json'], true)
    expect(doctor.code).toBe(0)
    expect(
      JSON.parse(doctor.stdout).every((item: { ok: boolean }) => item.ok),
    ).toBe(true)
  },
)

homeTest(
  'migrates current-format absolute personal sources and skill paths inside the home',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const base = join(home, '.atlas')
    mkdirSync(join(home, '.codex'))
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    const source = join(base, 'local-review')
    put(join(source, 'SKILL.md'), localSkill)
    const selection = { request: source, hosts: ['codex'] }
    const digest = createHash('sha256')
      .update(JSON.stringify([source, null, null, null, null]))
      .digest('hex')
    expect(run(['skill', 'add', source]).code).toBe(0)
    const manifestPath = join(base, 'atlas.json')
    put(
      manifestPath,
      JSON.stringify({
        ...json(manifestPath),
        sources: { old: join(base, 'packs') },
      }),
    )
    const skillManifest = join(base, 'atlas.skills.json')
    put(
      skillManifest,
      JSON.stringify({ schema: 1, skills: { 'local-review': selection } }),
    )
    const skillLock = join(base, 'atlas.skills.lock.json')
    const old = json(skillLock)
    Object.assign(old.skills['local-review'], {
      source: 'path:' + source,
      selection: digest,
      paths: [
        {
          requested: join(home, '.agents/skills/local-review'),
          destination: join(home, '.agents/skills/local-review'),
        },
        {
          requested: join(home, '.kiro/skills/local-review'),
          destination: join(home, '.kiro/skills/local-review'),
        },
        {
          requested: '/old-machine/.agents/skills/local-review',
          destination: '/old-machine/.agents/skills/local-review',
        },
      ],
    })
    put(skillLock, JSON.stringify(old))
    const installed = join(home, '.agents/skills/local-review')
    const marker = join(installed, '.atlas-skill.json')
    put(
      marker,
      JSON.stringify({ ...json(marker), source: 'path:' + source }) + '\n',
    )
    rmSync(join(base, 'skill-installs.json'))
    rmSync(join(base, 'skill-cache'), { recursive: true })
    const result = run(['sync'])
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('no selected host on this machine uses it')
    expect(result.stdout).toContain(
      'Skipped legacy skill paths outside this home.',
    )
    expect(run(['doctor']).code).toBe(0)
    expect(json(manifestPath).sources.old).toBe('.atlas/packs')
    expect(json(skillManifest).skills['local-review'].request).toBe(
      './.atlas/local-review',
    )
    expect(json(skillLock).skills['local-review'].source).toBe(
      'path:.atlas/local-review',
    )
    expect(readFileSync(skillLock, 'utf8')).not.toContain('paths')
    const updated = localSkill + '\nA new version.\n'
    put(join(source, 'SKILL.md'), updated)
    const upgrade = run(['skill', 'add', source])
    expect(upgrade.stderr).toBe('')
    expect(upgrade.stdout).toContain('update:')
    expect(readFileSync(join(installed, 'SKILL.md'), 'utf8')).toBe(updated)
  },
)

homeTest.each([
  ['atlas.json', 'rules/personal.md', ['source', 'add', 'other', 'catalog']],
  ['atlas.lock.json', 'atlas.json', ['sync']],
  [
    'atlas.skills.lock.json',
    'rules/personal.md',
    ['skill', 'add', './my-skill', '--host', 'codex'],
  ],
  ['atlas.skills.json', 'atlas.lock.json', ['add', 'react']],
] as const)(
  'rejects a personal %s link to %s before changing any destinations',
  (state, linked, args) => {
    const cwd = fixture()
    const home = homeFixture()
    const base = join(home, '.atlas')
    mkdirSync(join(home, '.codex'))
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    put(join(cwd, 'my-skill/SKILL.md'), localSkill)
    const target = join(base, linked)
    const original = readFileSync(target)
    const stateFile = join(base, state)
    rmSync(stateFile, { force: true })
    symlinkSync(target, stateFile)
    const guidance = join(home, '.codex/AGENTS.md')
    rmSync(guidance)
    const rejected = run([...args])
    expect(rejected.code).toBe(1)
    expect(rejected.stderr).toContain('Atlas state')
    expect(readFileSync(target)).toEqual(original)
    expect(existsSync(guidance)).toBe(false)
    expect(existsSync(join(home, '.agents'))).toBe(false)
  },
)

homeTest(
  'doctor warns about a missing guidance manifest for a home with only skills',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    put(join(cwd, 'my-skill/SKILL.md'), localSkill)
    const run = runner(cwd, home)
    expect(run(['skill', 'add', './my-skill', '--host', 'claude']).code).toBe(0)
    const doctor = run(['doctor', '--json'])
    expect(doctor.code).toBe(0)
    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        file: '~/.atlas/atlas.json',
        message: expect.stringContaining('No personal guidance profile'),
      }),
    )
  },
)

homeTest(
  'migrates a legacy absolute catalog origin and can sync again from the migrated state',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const base = join(home, '.atlas')
    const formerProject = join(base, 'legacy-project')
    const catalog = join(formerProject, 'catalog')
    put(
      join(formerProject, 'atlas.json'),
      JSON.stringify({ schema: 1, packs: {}, sources: { team: 'catalog' } }),
    )
    put(
      join(catalog, 'local/1.0.0.json'),
      JSON.stringify({
        schema: 1,
        name: 'local',
        version: '1.0.0',
        resources: [{ kind: 'skill', path: 'skills/local-review' }],
      }),
    )
    put(join(catalog, 'local/skills/local-review/SKILL.md'), localSkill)
    mkdirSync(join(home, '.codex'))
    const source = 'catalog:catalog:local/skills/local-review'
    const request = 'team/local@1.0.0'
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    expect(runner(formerProject, home)(['skill', 'add', request]).code).toBe(0)
    const selectionsPath = join(base, 'atlas.skills.json')
    const selections = json(selectionsPath)
    selections.skills['local-review'].from = formerProject
    put(selectionsPath, JSON.stringify(selections))
    const lockPath = join(base, 'atlas.skills.lock.json')
    const lock = json(lockPath)
    lock.skills['local-review'].source = source
    lock.skills['local-review'].selection = createHash('sha256')
      .update(JSON.stringify([request, null, null, null, formerProject]))
      .digest('hex')
    put(lockPath, JSON.stringify(lock))
    const marker = join(home, '.agents/skills/local-review/.atlas-skill.json')
    put(marker, JSON.stringify({ ...json(marker), source }))
    rmSync(join(base, 'skill-installs.json'))
    rmSync(join(base, 'skill-cache'), { recursive: true })
    expect(run(['sync']).stderr).toBe('')
    expect(json(selectionsPath).skills['local-review'].from).toBe(
      '.atlas/legacy-project',
    )
    expect(json(lockPath).skills['local-review'].source).toBe(
      'catalog:.atlas/legacy-project/catalog:local/skills/local-review',
    )
    expect(run(['sync']).code).toBe(0)
  },
)

homeTest(
  'personal init seeds no packs and remove restores the empty profile without changing the project',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    mkdirSync(join(home, '.claude'))
    const run = runner(cwd, home)
    const profile = join(home, '.atlas')
    const guidance = join(home, '.claude/CLAUDE.md')
    expect(run(['init']).code).toBe(0)
    expect(json(join(profile, 'atlas.json')).packs).toEqual({})
    expect(json(join(profile, 'atlas.lock.json')).packs).toEqual({})
    const initial = readFileSync(guidance)
    expect(initial.toString()).not.toContain('<!-- pack:')
    expect(run(['add', 'react']).code).toBe(0)
    expect(readFileSync(guidance, 'utf8')).toContain(
      '<!-- pack: react@1.0.0 -->',
    )
    expect(run(['remove', 'react', '--path', 'web']).code).toBe(2)
    expect(run(['remove', 'react']).code).toBe(0)
    expect(json(join(profile, 'atlas.json')).packs).toEqual({})
    expect(json(join(profile, 'atlas.lock.json')).packs).toEqual({})
    expect(readFileSync(guidance)).toEqual(initial)
    expect(readdirSync(cwd)).toEqual([])
  },
)

homeTest(
  "personal commands refuse .atlas linked to another project's state",
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const other = join(home, 'independent-project')
    const manifest = '{"schema":1,"packs":{}}\n'
    put(join(other, 'atlas.json'), manifest)
    symlinkSync(other, join(home, '.atlas'), 'dir')
    const run = runner(cwd, home)
    for (const args of [['init'], ['source', 'add', 'mine', '.'], ['sync']]) {
      const result = run(args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('.atlas must be a real directory')
    }
    expect(readFileSync(join(other, 'atlas.json'), 'utf8')).toBe(manifest)
    expect(readdirSync(other)).toEqual(['atlas.json'])
  },
)

homeTest(
  'personal sync and doctor report a fixed-host skill when that host is absent',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    mkdirSync(join(home, '.claude'))
    put(join(cwd, 'local-review/SKILL.md'), localSkill)
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    expect(
      run(['skill', 'add', './local-review', '--host', 'codex']).code,
    ).toBe(0)
    rmSync(join(home, '.agents'), { recursive: true })
    const note =
      'Skipped local-review: its hosts (codex) are not active on this machine.'
    for (const args of [['sync', '--dry-run'], ['sync'], ['doctor']]) {
      const result = run(args)
      expect(result.code).toBe(0)
      expect(result.stdout).toContain(note)
    }
    expect(existsSync(join(home, '.agents'))).toBe(false)
  },
)

homeTest(
  'personal source registration and doctor warn about a catalog resolved outside the profile',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const profile = join(home, '.atlas')
    const catalog = join(cwd, 'catalog')
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    put(join(catalog, 'example/1.0.0.md'), '# External catalog\n')
    symlinkSync(catalog, join(profile, 'linked'), 'dir')
    const note =
      'Source "outside" resolves outside ~/.atlas. This profile is not portable with this source.'
    const added = run(['source', 'add', 'outside', join(profile, 'linked')])
    expect(added.code).toBe(0)
    expect(added.stdout).toContain(note)
    const doctor = run(['doctor', '--json'])
    expect(doctor.code).toBe(0)
    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({ level: 'warn', message: note }),
    )
  },
)

homeTest(
  'profile ignore maintenance preserves authored bytes and appends only missing rules',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd, home)
    expect(run(['init']).code).toBe(0)
    const ignore = join(home, '.atlas/.gitignore')
    const generated = readFileSync(ignore, 'utf8')
    const authored = Buffer.from([35, 32, 255, 13, 10])
    const withMissingRule = Buffer.concat([
      authored,
      Buffer.from(
        generated.replace('/skill-installs.json\n', '') + '/local-only',
      ),
    ])
    writeFileSync(ignore, withMissingRule)
    expect(run(['sync']).code).toBe(0)
    const expected = Buffer.concat([
      withMissingRule,
      Buffer.from('\n/skill-installs.json\n'),
    ])
    expect(readFileSync(ignore)).toEqual(expected)
    expect(run(['sync']).code).toBe(0)
    expect(readFileSync(ignore)).toEqual(expected)
  },
)
