import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { directory, homeDirectory } from './homes.ts'
import { commandStderr } from './command-stderr.ts'
import { childEnvironment } from './child-environment.ts'

export const cli = fileURLToPath(new URL('../../src/main.ts', import.meta.url))

export const instructions =
  '---\nname: review-check\ndescription: Review a bounded change.\n---\n\nReview the diff.\n'

export function fixture() {
  return directory('atlas-skill-test-')
}

export function homeFixture() {
  return homeDirectory('atlas-skill-test-home-')
}

export function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({ PATH: '', CODEX_HOME: '', COPILOT_HOME: '' }),
  })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: commandStderr(result.stderr.toString(), args),
  }
}

export function localSkill(root: string) {
  const directory = join(root, 'review-check')
  mkdirSync(directory)
  writeFileSync(join(directory, 'SKILL.md'), instructions)

  return directory
}

export function selectProjectHosts(cwd: string, hosts: string[]) {
  const path = join(cwd, 'atlas.skills.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.skills['review-check'].hosts = hosts
  writeFileSync(path, JSON.stringify(manifest))
}

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

// Runs one skills module call in a child process that exits at a hook, as a
// crash would. The process leaves both write locks in the .atlas folder of
// state, the project or the home. A user removes them after confirming that
// no Atlas process runs.
export function interrupt(cwd: string, call: string, state = cwd) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import * as skills from ${JSON.stringify(skillsModule)};\nawait skills.${call};`,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.stderr.toString()).toBe('')
  expect(child.exitCode).toBe(75)

  for (const lock of ['.skill-write-lock', '.write-lock']) {
    expect(existsSync(join(state, '.atlas', lock))).toBe(true)
    rmSync(join(state, '.atlas', lock), { recursive: true })
  }
}

// A personal Claude update that stopped after it staged a file. links
// builds the user's host folder links before the install.
export function personalUpdate(home: string, links: () => void) {
  const cwd = fixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  links()

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
    home,
  )

  return { cwd, scope }
}

export function expectRecovered(cwd: string, scope: string[], home: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
}

// Interrupts skill remove of review-check in a project at a removal hook.
export function interruptRemoval(cwd: string, hook: string) {
  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "project" }, { ${hook}: () => process.exit(75) })`,
  )
}

export function successWithWarnings(
  cwd: string,
  ...args: string[]
): ReturnType<typeof run> {
  const result = run(cwd, ...args)

  expect(result.code).toBe(0)

  return result
}

export function success(
  cwd: string,
  ...args: string[]
): ReturnType<typeof run> {
  const result = successWithWarnings(cwd, ...args)

  expect(result.stderr).toBe('')

  return result
}

export function expectNoOutput(
  result: ReturnType<typeof run>,
  text: string,
): void {
  expect(result.stdout).not.toContain(text)
  expect(result.stderr).not.toContain(text)
}

export function installedCopy(scope: 'project' | 'user', linked = false) {
  const cwd = fixture()
  const user = scope === 'user'
  const root = user ? join(homeFixture(), 'atlas home') : cwd
  const flags = user ? ['--scope', 'user', '--home', root] : []
  const host = join(root, '.claude')
  const base = join(host, 'skills')

  const copy = join(
    linked ? join(root, '.agents/skills') : base,
    'review-check',
  )

  if (user) mkdirSync(host, { recursive: true })

  if (linked) {
    const agents = join(root, '.agents/skills')
    mkdirSync(agents, { recursive: true })
    symlinkSync(agents, base, 'dir')
  }

  localSkill(cwd)
  success(cwd, 'init', ...flags)
  success(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...flags)

  const config = user ? join(root, '.atlas') : root

  const records = [
    join(config, 'atlas.skills.json'),
    join(config, 'atlas.skills.lock.json'),
    join(root, '.atlas/skill-installs.json'),
  ]

  const transactions = join(root, '.atlas/skill-transactions')
  expect(readdirSync(transactions)).toEqual([])

  return { cwd, root, flags, host, base, copy, records, transactions }
}
