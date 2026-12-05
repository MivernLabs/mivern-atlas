import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import {
  addPack,
  addSource,
  createProject,
  initProject,
  syncProject,
  updateSource,
  removeSource,
} from '../../src/project/index.ts'
import {
  installSkillLines,
  listSkills,
  updateSkills,
} from '../../src/skills/index.ts'
import { fixtureGit, gitFixtures } from './git-fixture.ts'

const fixtures = gitFixtures()
const { git, createRepository, githubFixture, remote } = fixtures
const options = { scope: 'project', flags: '' } as const
let fetchMock: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>

beforeEach(() => {
  const denied = Object.assign(
    async () => new Response(null, { status: 401 }),
    {
      preconnect: fetch.preconnect,
    },
  )

  fetchMock = spyOn(globalThis, 'fetch').mockImplementation(denied)
})

afterEach(() => fetchMock.mockRestore())

function put(file: string, text: string) {
  const path = join(fixtures.repository, 'packs', file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function commit(message: string) {
  git('add', '-A')
  git('commit', '-m', message)

  return git('rev-parse', 'HEAD')
}

function skill(body: string) {
  return `---\nname: review\ndescription: Fixture skill.\n---\n\n${body}\n`
}

function setup() {
  createRepository()

  const descriptor = (name: string) =>
    JSON.stringify({
      schema: 1,
      name,
      version: '1.0.0',
      resources:
        name === 'review'
          ? [
              { kind: 'instructions', path: 'rules.md' },
              { kind: 'skill', path: 'skills/review' },
            ]
          : [{ kind: 'instructions', path: 'rules.md' }],
    })

  put('review/1.0.0.json', descriptor('review'))
  put('other/1.0.0.json', descriptor('other'))
  put('other/rules.md', '# Other rules\n')
  put('review/skills/review/SKILL.md', skill('First.'))
  const initial = commit('Publish packs and skill')

  const root = join(fixtures.fixture, 'project')
  mkdirSync(join(root, 'app'), { recursive: true })

  return { initial, project: createProject(root), root }
}

test.skipIf(!fixtureGit)(
  'moves the source only when all pack and skill pins match',
  async () => {
    const { initial, root, project } = setup()

    await githubFixture(async () => {
      await initProject(project)

      await addSource(
        project,
        'team',
        'https://github.com/mivern/handbook',
        initial,
        'packs',
      )

      await addPack(project, 'team/review')
      await addPack(project, 'team/other', 'app')

      await installSkillLines(root, 'team/review', {
        ...options,
        hosts: ['codex'],
      })

      const files = [
        'atlas.json',
        'atlas.lock.json',
        'atlas.skills.lock.json',
        'AGENTS.md',
        'app/AGENTS.md',
      ]

      const history = () =>
        files.map((file) => readFileSync(join(root, file), 'utf8'))

      const before = history()

      put('unrelated.txt', 'New catalog content.')
      const preserved = commit('Add unrelated file')
      git('tag', 'preserved')

      await updateSource(project, 'team', { ref: 'preserved', dryRun: true })
      expect(history()).toEqual(before)

      put('review/rules.md', '# Changed rules\n')
      put('review/skills/review/SKILL.md', skill('Changed.'))
      rmSync(join(fixtures.repository, 'packs/other/1.0.0.json'))
      commit('Change pinned files')

      const rejected = await updateSource(project, 'team', {
        ref: 'refs/heads/main',
        dryRun: false,
      }).catch((error: Error) => error.message)

      expect(rejected).toContain(
        'Pack team/review@1.0.0 (root) changed at the new commit.',
      )

      expect(rejected).toContain(
        'Pack team/other@1.0.0 (scope "app") is missing at the new commit.',
      )

      expect(rejected).toContain('Skill review (team/review@1.0.0)')
      expect(history()).toEqual(before)

      await updateSource(project, 'team', { ref: 'preserved', dryRun: false })
      const [manifest, lock, skillLock, rootRules, scopedRules] = history()
      expect(JSON.parse(manifest!).sources.team.ref).toBe(preserved)
      expect(JSON.parse(lock!).packs['team/review'].commit).toBe(preserved)

      expect(JSON.parse(lock!).scopes.app.packs['team/other'].commit).toBe(
        preserved,
      )

      expect(JSON.parse(skillLock!).skills.review.revision).toBe(
        `1.0.0@${preserved}`,
      )

      expect([rootRules, scopedRules]).toEqual(before.slice(3))

      const refresh: unknown[] = []

      await updateSkills(
        root,
        {
          ...options,
          names: [],
          ref: undefined,
          dryRun: false,
          home: undefined,
          onProgress: undefined,
        },
        (lines) => refresh.push(...lines),
      )

      expect(listSkills(root, 'project')[0]?.revision).toBe(
        `1.0.0@${preserved}`,
      )

      expect(JSON.stringify(refresh)).toContain(' is current.')

      expect(
        JSON.parse(
          readFileSync(join(root, '.atlas/skill-installs.json'), 'utf8'),
        ).skills.review[0].revision,
      ).toBe(`1.0.0@${initial}`)

      const pending = await syncProject(project, true, true)
      expect(pending.failure).toBeUndefined()
      expect(pending.changes).toEqual([])

      rmSync(join(root, '.atlas/skill-cache'), { recursive: true })
      rmSync(join(root, '.agents/skills/review'), { recursive: true })
      expect((await syncProject(project)).failure).toBeUndefined()
      expect((await syncProject(project, true)).failure).toBeUndefined()

      expect(
        readFileSync(join(root, '.agents/skills/review/SKILL.md'), 'utf8'),
      ).toContain('First.')
    }, remote)
  },
)

test.skipIf(!fixtureGit)(
  'moves the source through a symlinked project',
  async () => {
    const { initial, root, project } = setup()
    const alias = join(fixtures.fixture, 'linked-project')
    symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir')

    await githubFixture(async () => {
      await initProject(project)

      await addSource(
        project,
        'team',
        'https://github.com/mivern/handbook',
        initial,
        'packs',
      )

      await installSkillLines(alias, 'team/review', {
        ...options,
        hosts: ['codex'],
      })

      put('unrelated.txt', 'New catalog content.')
      const commitId = commit('Add unrelated file')

      await updateSource(createProject(alias), 'team', {
        ref: commitId,
        dryRun: false,
      })

      const manifest = JSON.parse(
        readFileSync(join(root, 'atlas.json'), 'utf8'),
      )

      expect(manifest.sources.team.ref).toBe(commitId)
      expect(listSkills(root, 'project')[0]?.revision).toBe(`1.0.0@${commitId}`)
    }, remote)
  },
)

test.skipIf(!fixtureGit)(
  'a direct GitHub skill requires a ref and keeps its stored path on refresh',
  async () => {
    const { initial, root } = setup()
    const request = 'https://github.com/mivern/handbook'
    const path = 'packs/review/skills/review'

    const update = {
      ...options,
      home: undefined,
      dryRun: false,
      onProgress: undefined,
      names: ['review'],
    }

    await githubFixture(async () => {
      await installSkillLines(root, request, {
        ...options,
        ref: initial,
        path,
        hosts: ['codex'],
      })

      put('review/skills/review/SKILL.md', skill('Second.'))
      const latest = commit('Publish changed skill')

      const show = () =>
        readFileSync(join(root, '.agents/skills/review/SKILL.md'), 'utf8')

      await expect(
        updateSkills(root, { ...update, ref: undefined }, () => {}),
      ).rejects.toThrow('Pass --ref')

      await updateSkills(
        root,
        { ...update, ref: 'refs/heads/main', dryRun: true },
        () => {},
      )

      expect(show()).toContain('First.')

      await updateSkills(root, { ...update, ref: 'refs/heads/main' }, () => {})
      expect(show()).toContain('Second.')
      expect(listSkills(root, 'project')[0]?.revision).toBe(latest)

      expect(
        JSON.parse(readFileSync(join(root, 'atlas.skills.json'), 'utf8')).skills
          .review.path,
      ).toBe(path)
    }, remote)
  },
)

test.skipIf(!fixtureGit)(
  'moves a catalog in user scope and updates its skill pin',
  async () => {
    const { initial, root } = setup()
    const home = join(fixtures.fixture, 'profile')
    mkdirSync(home)
    const profile = createProject(root, 'user', home)

    const user = {
      scope: 'user',
      flags: ' --scope user',
      home,
      hosts: ['codex'],
    } as const

    await githubFixture(async () => {
      await initProject(profile)

      await addSource(
        profile,
        'team',
        'https://github.com/mivern/handbook',
        initial,
        'packs',
      )

      await installSkillLines(root, 'team/review', {
        ...user,
        hosts: ['codex'],
      })

      put('unrelated.txt', 'New content.')
      const next = commit('Extend catalog')

      const result = await updateSource(profile, 'team', {
        ref: next,
        dryRun: false,
      })

      expect(JSON.stringify(result)).toContain('source team')
      expect(listSkills(root, 'user', home)[0]?.revision).toBe(`1.0.0@${next}`)
    }, remote)
  },
)

test.skipIf(!fixtureGit)(
  'checks personal selections from the project without changing personal files',
  async () => {
    const { initial, root, project } = setup()
    const home = join(fixtures.fixture, 'profile')
    mkdirSync(home)
    const withHome = createProject(root, 'project', home)

    await githubFixture(async () => {
      await initProject(project)

      await addSource(
        project,
        'team',
        'https://github.com/mivern/handbook',
        initial,
        'packs',
      )

      await installSkillLines(root, 'team/review', {
        scope: 'user',
        flags: ' --scope user',
        home,
        hosts: ['codex'],
      })

      const lock = join(home, '.atlas/atlas.skills.lock.json')
      const before = readFileSync(lock, 'utf8')

      const blocked = await removeSource(withHome, 'team').catch(
        (error: Error) => error.message,
      )

      expect(blocked).toContain('atlas skill remove review --scope user --home')
      put('review/skills/review/SKILL.md', skill('Changed.'))
      const changed = commit('Change pinned skill')

      await expect(
        updateSource(withHome, 'team', { ref: changed, dryRun: false }),
      ).rejects.toThrow('in your personal profile changed')

      expect(readFileSync(lock, 'utf8')).toBe(before)

      put('review/skills/review/SKILL.md', skill('First.'))
      const same = commit('Restore pinned skill')
      await updateSource(withHome, 'team', { ref: same, dryRun: false })
      expect(readFileSync(lock, 'utf8')).toBe(before)
      rmSync(join(home, '.atlas/skill-cache'), { recursive: true })
      const report = await syncProject(createProject(root, 'user', home))

      expect(report.failure).toBeUndefined()
      expect(readFileSync(lock, 'utf8')).toBe(before)
    }, remote)
  },
)

test.skipIf(!fixtureGit)(
  'source update stops at the first rate-limited pin and keeps GitHub advice',
  async () => {
    const { initial, project } = setup()
    const next = 'b'.repeat(40)

    await githubFixture(async () => {
      await initProject(project)

      await addSource(
        project,
        'team',
        'https://github.com/mivern/handbook',
        initial,
        'packs',
      )

      await addPack(project, 'team/review')
      await addPack(project, 'team/other', 'app')
    }, remote)

    const requests: string[] = []
    const reset = 2_000_000_000

    fetchMock.mockImplementation(
      Object.assign(
        async (input: string | URL | Request) => {
          const url = new URL(input instanceof Request ? input.url : input)
          requests.push(url.pathname)

          if (url.pathname.endsWith(`/git/commits/${next}`))
            return Response.json({ sha: next })

          return new Response(null, {
            status: 429,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': String(reset),
            },
          })
        },
        { preconnect: fetch.preconnect },
      ),
    )

    const original = readFileSync(project.manifest, 'utf8')

    const rejected = await updateSource(project, 'team', {
      ref: next,
      dryRun: false,
    }).catch((error: Error) => error.message)

    expect(rejected).toContain('The GitHub API rate limit was reached.')
    expect(rejected).toContain(new Date(reset * 1000).toISOString())
    expect(rejected).not.toContain('atlas remove')

    expect(
      requests.map((path) => path.split('/repos/mivern/handbook')[1]),
    ).toEqual([`/git/commits/${next}`, '/contents/packs/review/1.0.0.json'])

    expect(readFileSync(project.manifest, 'utf8')).toBe(original)
  },
)
