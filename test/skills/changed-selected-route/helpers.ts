import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import {
  diagnosticRow,
  linkedHomeSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../../support/index.ts'

const { fixture, homeFixture, run, success } = skillsSupport
const { catalogPack } = linkedHomeSupport

export const loadNote =
  'atlas sync changes no skill while a selected skill fails to load or to plan its install.'

export function failedRows(stdout: string): string[] {
  const prefix = `  ${terminalSymbols().fail} `

  return stdout.split('\n').filter((line) => line.startsWith(prefix))
}

export function syncFailure(result: { stderr: string }): string {
  const prefix = `${terminalSymbols().fail} `

  const line = result.stderr
    .trim()
    .split('\n')
    .find((entry) => entry.startsWith(prefix))

  expect(line).toBeDefined()

  return line!.slice(prefix.length)
}

export function syncCommand(scope: 'user' | 'project', root: string): string {
  return scope === 'user'
    ? `atlas sync --scope user --home ${shellArgument(root)}`
    : 'atlas sync'
}

export function namedSkill(root: string, name: string): void {
  const directory = join(root, name)
  mkdirSync(directory, { recursive: true })

  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Skill ${name}\n---\nRun ${name}.\n`,
  )
}

export function setProfileHosts(root: string, hosts: string[]): void {
  const profile = join(root, '.atlas/atlas.json')
  const config = JSON.parse(readFileSync(profile, 'utf8'))
  writeFileSync(profile, JSON.stringify({ ...config, hosts }))
}

export function initUserHome(hosts: string[]) {
  const cwd = fixture()
  const root = join(homeFixture(), 'atlas home')
  const flags = ['--scope', 'user', '--home', root]

  for (const host of hosts) {
    const dir = host === 'codex' ? '.codex' : `.${host}`
    mkdirSync(join(root, dir), { recursive: true })
  }

  success(cwd, 'init', ...flags)
  setProfileHosts(root, hosts)
  success(cwd, 'sync', ...flags)

  return { cwd, root, flags }
}

export function moveRouteToLockOnly(
  root: string,
  name: string,
  destination?: string,
): void {
  const installsPath = join(root, '.atlas/skill-installs.json')
  const installs = JSON.parse(readFileSync(installsPath, 'utf8'))
  const [route] = installs.skills[name]
  delete installs.skills[name]
  writeFileSync(installsPath, JSON.stringify(installs))

  const lockPath = join(root, '.atlas/atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))

  lock.skills[name].paths = [
    {
      requested: route.requested,
      destination: destination ?? route.destination,
    },
  ]

  writeFileSync(lockPath, JSON.stringify(lock))
}

export function expectMatchingOverlap(options: {
  cwd: string
  flags: string[]
  overlapPath: string
  rowFile: string
}) {
  const { cwd, flags, overlapPath, rowFile } = options
  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncFailure(sync)

  expect(syncFailure(dry)).toBe(message)

  expect(message).toBe(
    `Multiple planned destinations overlap at ${shownPath(overlapPath)}. Give each host destination its own path.`,
  )

  expect(doctor.stdout).toMatch(diagnosticRow('fail', rowFile, `${message}\n`))
  expect(doctor.stdout).not.toContain('changed during reconciliation')

  return { doctor, message }
}

function createCatalogSkill(catalog: string): void {
  catalogPack(catalog, 'notes', '1.0.0', [
    { kind: 'skill', path: 'skills/notes-check' },
  ])

  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })

  writeFileSync(
    join(catalog, 'notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes check.\n---\n\nCheck notes.\n',
  )
}

export function setupCatalogSkill(scope: 'project' | 'user') {
  if (scope === 'project') {
    const cwd = fixture()
    const catalog = join(cwd, 'catalog')
    createCatalogSkill(catalog)
    success(cwd, 'init')

    const manifestPath = join(cwd, 'atlas.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

    writeFileSync(
      manifestPath,
      JSON.stringify({ ...manifest, sources: { team: './catalog' } }),
    )

    success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')

    return { cwd, root: cwd, manifestPath, catalog, flags: [] as string[] }
  }

  const { cwd, root, flags } = initUserHome(['codex'])
  const catalog = join(root, 'catalog')
  createCatalogSkill(catalog)

  const manifestPath = join(root, '.atlas/atlas.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

  writeFileSync(
    manifestPath,
    JSON.stringify({ ...manifest, sources: { team: './catalog' } }),
  )

  success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex', ...flags)

  return { cwd, root, manifestPath, catalog, flags }
}

export function targetFixture(scope: 'project' | 'user') {
  const paths = scope === 'user' ? initUserHome(['codex', 'claude']) : project()
  const label = (path: string) => (scope === 'user' ? `~/${path}` : path)

  return { ...paths, label }
}

function project() {
  const cwd = fixture()
  success(cwd, 'init')

  return { cwd, root: cwd, flags: [] as string[] }
}
