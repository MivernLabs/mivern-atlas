import { join } from 'node:path'
import { mkdirSync, rmSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect } from 'bun:test'
import { personalProfileSupport, homesSupport } from '../../support/index.ts'

const { fixture, homeFixture, runner, put, localSkill, json } =
  personalProfileSupport

const { homeTest } = homesSupport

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
