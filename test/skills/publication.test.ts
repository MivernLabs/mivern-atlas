import { basename, sep, join, relative } from 'node:path'
import {
  writeFileSync,
  readdirSync,
  readFileSync,
  existsSync,
  renameSync,
  mkdirSync,
  symlinkSync,
  rmSync,
  statSync,
  rmdirSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { renderLines } from '../../src/output/index.ts'
import { installSkillLines } from '../../src/skills/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, homeTest } = homesSupport
const { fixture, localSkill, instructions, homeFixture, run } = skillsSupport

// The release targets each bind a native no-replace rename.
const nativePlatform = ['darwin', 'linux', 'win32'].includes(process.platform)

test('skill updates stage inside skills and clean up after successful and failed publication', async () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const base = join(cwd, '.agents/skills')
  const installed = join(base, 'review-check/SKILL.md')

  const installOptions = {
    scope: 'project' as const,
    flags: '',
    hosts: ['codex' as const],
  }

  await installSkillLines(cwd, './review-check', installOptions)
  const updated = instructions + '\nNew instructions.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)

  const markdownOutsideSkills = () =>
    readdirSync(join(cwd, '.agents'), {
      recursive: true,
      encoding: 'utf8',
    }).filter(
      (path) => path.endsWith('.md') && !path.startsWith(`skills${sep}`),
    )

  expect(markdownOutsideSkills()).toEqual([])

  await expect(
    installSkillLines(cwd, './review-check', installOptions, (staged) => {
      expect(relative(base, staged).split(sep).join('/')).toMatch(
        /^\.atlas-staging-review-check\.[^/]+\/staged$/,
      )

      expect(markdownOutsideSkills()).toEqual([])
      expect(readFileSync(join(staged, 'SKILL.md'), 'utf8')).toBe(updated)
      expect(readFileSync(installed, 'utf8')).toBe(instructions)
      throw new Error('Injected publish failure')
    }),
  ).rejects.toThrow('Injected publish failure')

  expect(readFileSync(installed, 'utf8')).toBe(instructions)
  expect(readdirSync(base)).toEqual(['review-check'])
  expect(markdownOutsideSkills()).toEqual([])

  expect(
    renderLines(await installSkillLines(cwd, './review-check', installOptions)),
  ).toContain('update:')

  expect(readFileSync(installed, 'utf8')).toBe(updated)
  expect(readdirSync(base)).toEqual(['review-check'])
  expect(markdownOutsideSkills()).toEqual([])
})

test('forces two-rename publication and restores the backup when the second rename fails', async () => {
  const cwd = fixture()
  const source = localSkill(cwd)

  const options = {
    scope: 'project' as const,
    flags: '',
    hosts: ['codex' as const],
  }

  await installSkillLines(cwd, './review-check', options)
  const base = join(cwd, '.agents/skills')
  const installed = join(base, 'review-check/SKILL.md')
  const ledger = join(cwd, 'atlas.skills.lock.json')
  const before = readFileSync(ledger)
  const updated = instructions + '\nUpdated.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)
  const renames: string[] = []
  let fail = true

  const hooks = {
    exchange: () => false,
    rename(from: string, to: string) {
      renames.push(basename(from))

      if (basename(from) === 'staged' && fail) {
        expect(existsSync(installed)).toBe(false)
        throw new Error('Injected second rename failure')
      }

      renameSync(from, to)
    },
  }

  await expect(
    installSkillLines(cwd, './review-check', options, undefined, hooks),
  ).rejects.toThrow('Injected second rename failure')

  expect(renames.splice(0)).toEqual(['review-check', 'staged', 'previous'])
  expect(readFileSync(installed, 'utf8')).toBe(instructions)
  expect(readFileSync(ledger)).toEqual(before)
  expect(readdirSync(base)).toEqual(['review-check'])
  fail = false

  expect(
    renderLines(
      await installSkillLines(cwd, './review-check', options, undefined, hooks),
    ),
  ).toContain('update:')

  expect(renames).toEqual(['review-check', 'staged'])
  expect(readFileSync(installed, 'utf8')).toBe(updated)
  expect(readdirSync(base)).toEqual(['review-check'])
})

homeTest(
  'refuses to publish to a stale skill base when the user relinks it during staging',
  async () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    const former = join(home, 'former')
    const next = join(home, 'next')
    const linked = join(home, '.claude/skills')
    for (const dir of [former, next, join(home, '.claude')]) mkdirSync(dir)
    symlinkSync(former, linked)

    const options = {
      scope: 'user' as const,
      flags: ` --scope user --home ${home}`,
      hosts: ['claude' as const],
      home,
    }

    await expect(
      installSkillLines(cwd, './review-check', options, () => {
        rmSync(linked)
        symlinkSync(next, linked)
      }),
    ).rejects.toThrow('changed during reconciliation')

    expect(readdirSync(former)).toEqual([])
    expect(readdirSync(next)).toEqual([])

    expect(
      renderLines(await installSkillLines(cwd, './review-check', options)),
    ).toContain('install:')

    expect(readFileSync(join(next, 'review-check/SKILL.md'), 'utf8')).toBe(
      instructions,
    )
  },
)

test.skipIf(!nativePlatform)(
  'native no-replace skill publication keeps a late empty destination',
  async () => {
    const cwd = fixture()
    localSkill(cwd)
    const target = join(cwd, '.claude/skills/review-check')
    let inode: number | undefined

    await expect(
      installSkillLines(
        cwd,
        './review-check',
        { scope: 'project', flags: '', hosts: ['claude'] },
        undefined,
        {
          beforeNoReplace(destination) {
            mkdirSync(destination)
            inode = statSync(destination).ino
          },
        },
      ),
    ).rejects.toThrow('already exists')

    expect(inode).toBeDefined()
    expect(statSync(target).ino).toBe(inode!)
    expect(readdirSync(target)).toEqual([])
    expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
    expect(existsSync(join(cwd, 'atlas.skills.lock.json'))).toBe(false)
  },
)

test.skipIf(!nativePlatform)(
  'native backup restoration leaves a late destination and retains the backup',
  async () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    const options = {
      scope: 'project' as const,
      flags: '',
      hosts: ['claude' as const],
    }

    await installSkillLines(cwd, './review-check', options)
    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
    const target = join(cwd, '.claude/skills/review-check')
    let restore = false

    await expect(
      installSkillLines(cwd, './review-check', options, undefined, {
        exchange: () => false,
        beforeNoReplace(destination) {
          if (restore) mkdirSync(destination)
          else {
            restore = true
            throw new Error('Interrupted publication')
          }
        },
      }),
    ).rejects.toThrow('already exists')

    expect(readdirSync(target)).toEqual([])
    rmdirSync(target)
    const recovered = run(cwd, 'sync')
    expect(recovered.code).toBe(0)
    expect(recovered.stdout).toContain('Restored interrupted skill backup')
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test('publication leaves a replacement copy that appeared during a busy backup move', async () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const target = join(cwd, '.agents/skills/review-check')

  const options = {
    scope: 'project' as const,
    flags: '',
    hosts: ['codex' as const],
  }

  await installSkillLines(cwd, './review-check', options)
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  let calls = 0

  await expect(
    installSkillLines(cwd, './review-check', options, undefined, {
      platform: 'win32',
      exchange: () => false,
      rename(from) {
        calls++
        expect(from).toBe(target)
        renameSync(from, join(cwd, 'old-copy'))
        mkdirSync(from)
        writeFileSync(join(from, 'notes.md'), 'Mine.\n')
        throw Object.assign(new Error('busy'), { code: 'EPERM' })
      },
    }),
  ).rejects.toThrow('An unmanaged skill exists')

  expect(calls).toBe(1)
  expect(readFileSync(join(target, 'notes.md'), 'utf8')).toBe('Mine.\n')

  expect(readFileSync(join(cwd, 'old-copy', 'SKILL.md'), 'utf8')).toBe(
    instructions,
  )
})
