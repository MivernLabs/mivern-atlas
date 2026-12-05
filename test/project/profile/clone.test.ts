import { join, dirname } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  copyFileSync,
  existsSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { personalProfileSupport, homesSupport } from '../../support/index.ts'

const { put, fixture, homeFixture, runner, localSkill, json } =
  personalProfileSupport

const { homeTest } = homesSupport

const homeCommit = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const remoteSkill =
  '---\nname: remote-review\ndescription: GitHub fixture.\n---\n\nRemote skill body.\n'

const guide = '# Remote pack from the pinned commit\n'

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
      '.gitattributes',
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
