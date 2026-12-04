import { join } from 'node:path'
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, interrupt, run, success } =
  skillsSupport

const name = 'review-check'
const route = '.agents/skills/review-check'
const marker = '.atlas-skill.json'

function personalCopy() {
  const cwd = fixture()
  const source = localSkill(cwd)
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const copy = join(home, route)
  const state = join(home, '.atlas')

  success(cwd, 'init', ...scope)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)

  return { cwd, source, home, scope, copy, state }
}

test('personal removal can resume from a lock and marker with a legacy absolute source', () => {
  const { cwd, source, home, scope, copy, state } = personalCopy()
  const markerPath = join(copy, marker)
  const pinPath = join(state, 'atlas.skills.lock.json')
  const pins = JSON.parse(readFileSync(pinPath, 'utf8'))
  const pin = pins.skills[name]
  pin.source = `path:${shownPath(source)}`
  writeFileSync(pinPath, JSON.stringify(pins))

  writeFileSync(
    markerPath,
    JSON.stringify({ source: pin.source, sha256: pin.sha256 }) + '\n',
  )

  // A missing copy yields no removal journal. Put the same folder back after
  // removal stops between writing the selection and writing the lock.
  const aside = join(home, 'copy-aside')
  renameSync(copy, aside)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), ${JSON.stringify(name)}, { scope: 'user', home: ${JSON.stringify(home)} }, { afterSelections: () => process.exit(75) })`,
    home,
  )

  renameSync(aside, copy)

  expect(
    JSON.parse(readFileSync(join(state, 'atlas.skills.json'), 'utf8')).skills,
  ).toEqual({})

  expect(JSON.parse(readFileSync(pinPath, 'utf8')).skills[name].source).toBe(
    pin.source,
  )

  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)

  const result = run(cwd, 'skill', 'remove', name, ...scope)
  expect(result.code, result.stderr).toBe(0)
  expect(result.stdout + result.stderr).toContain('Removed skill copy at')
  expect(existsSync(copy)).toBe(false)
})

test.each(['skill remove', 'retirement'])(
  'personal %s keeps an unchanged hard-linked marker as unverified',
  (operation) => {
    const { cwd, home, scope, copy, state } = personalCopy()
    const markerPath = join(copy, marker)
    const bytes = readFileSync(markerPath, 'utf8')
    const otherLink = join(home, 'marker-link')
    linkSync(markerPath, otherLink)

    if (operation === 'retirement') {
      const profile = join(state, 'atlas.json')
      const config = JSON.parse(readFileSync(profile, 'utf8'))
      config.hosts = ['codex', 'claude']
      writeFileSync(profile, JSON.stringify(config))

      const selections = join(state, 'atlas.skills.json')
      const manifest = JSON.parse(readFileSync(selections, 'utf8'))
      manifest.skills[name].hosts = ['claude']
      writeFileSync(selections, JSON.stringify(manifest))
    }

    const args =
      operation === 'retirement' ? ['sync'] : ['skill', 'remove', name]

    const result = run(cwd, ...args, ...scope)
    expect(result.code, result.stderr).toBe(0)

    expect(result.stderr).toMatch(
      /its ownership could not be verified|Atlas could not verify its ownership/,
    )

    expect(result.stderr).not.toContain('differs from the file Atlas writes')
    expect(readFileSync(markerPath, 'utf8')).toBe(bytes)
    expect(readFileSync(otherLink, 'utf8')).toBe(bytes)
  },
)

test('sync names a folder marker on an adopted copy it retires', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const copy = join(cwd, route)
  const markerPath = join(copy, marker)
  success(cwd, 'init')
  cpSync(source, copy, { recursive: true })
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  unlinkSync(markerPath)
  mkdirSync(markerPath)
  skillsSupport.selectProjectHosts(cwd, ['claude'])

  for (const args of [['sync', '--dry-run'], ['sync']]) {
    const result = run(cwd, ...args)
    expect(result.code, result.stderr).toBe(0)
    expect(result.stderr).toContain('because it was adopted.')

    expect(result.stderr).toContain(
      `The skill copy marker at ${shownPath(markerPath)} is a directory.`,
    )

    expect(existsSync(markerPath)).toBe(true)
  }
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'sync keeps an adopted copy it cannot search during retirement',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    const copy = join(cwd, route)
    success(cwd, 'init')
    cpSync(source, copy, { recursive: true })
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    skillsSupport.selectProjectHosts(cwd, ['claude'])
    chmodSync(copy, 0o600)

    try {
      for (const args of [['sync', '--dry-run'], ['sync']]) {
        const result = run(cwd, ...args)
        expect(result.code, result.stderr).toBe(0)

        expect(result.stderr).toMatch(
          /(?:Would keep|Kept) the retired skill install record/,
        )

        expect(result.stderr).toContain('because it was adopted.')
        expect(result.stderr).toContain('Atlas cannot read the folder.')
        expect(result.stderr).not.toContain('Back it up')
        expect(result.stderr).not.toContain('To delete')
        expect(result.stderr).not.toContain('EACCES')
      }
    } finally {
      chmodSync(copy, 0o755)
    }

    expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  },
)
