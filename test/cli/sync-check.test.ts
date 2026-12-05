import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { dirname, join, relative } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, interrupt, localSkill, run, success } = skillsSupport

type Change = { path: string; action: string; diff?: string }

function files(root: string, folder = root): Map<string, string> {
  const result = new Map<string, string>()

  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)

    if (entry.isDirectory()) {
      for (const [file, contents] of files(root, path))
        result.set(file, contents)
    } else if (entry.isFile()) {
      result.set(
        relative(root, path).replaceAll('\\', '/'),
        readFileSync(path).toString('base64'),
      )
    }
  }

  return result
}

function checkThenApply(cwd: string): Change[] {
  const before = files(cwd)
  const checked = run(cwd, 'sync', '--check', '--diff', '--json')

  expect(checked.stderr).toBe('')
  expect(checked.code).toBe(3)

  const pending: { status: string; changes: Change[] } = JSON.parse(
    checked.stdout,
  )

  expect(pending.status).toBe('pending')

  const dry = success(cwd, 'sync', '--dry-run', '--json')
  expect(JSON.parse(dry.stdout)).toEqual(pending)
  expect(files(cwd)).toEqual(before)

  success(cwd, 'sync')

  const after = files(cwd)

  const changes = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .map((path) => ({
      path,
      action: !before.has(path)
        ? 'create'
        : !after.has(path)
          ? 'delete'
          : 'change',
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

  expect(pending.changes).toEqual(changes)

  expect(JSON.parse(success(cwd, 'sync', '--check', '--json').stdout)).toEqual({
    status: 'clean',
    changes: [],
  })

  return changes
}

function put(cwd: string, file: string, contents: string): void {
  const path = join(cwd, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

test('sync previews disabled sections and prints content only with --diff-text', () => {
  const cwd = fixture()
  const rule = 'PRIVATE rule text for the preview test.'
  success(cwd, 'init')
  success(cwd, 'add', 'core@1.1.0')

  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  manifest.disabled = { core: ['Scope and compatibility'] }

  put(cwd, 'atlas.json', JSON.stringify(manifest, null, 2) + '\n')
  put(cwd, '.atlas/rules/private.md', rule + '\n')

  const listed = success(cwd, 'sync', '--diff')
  expect(listed.stdout).toContain('AGENTS.md')
  expect(listed.stdout).not.toContain(rule)
  expect(listed.stdout).not.toContain('Trace callers')

  const text = success(cwd, 'sync', '--diff', '--diff-text', '--json')
  const report: { changes: Change[] } = JSON.parse(text.stdout)
  const patch = report.changes.find(({ path }) => path === 'AGENTS.md')?.diff

  expect(patch).toContain('+' + rule)
  expect(patch).toContain('-## Scope and compatibility')

  expect(checkThenApply(cwd)).toContainEqual({
    path: 'AGENTS.md',
    action: 'change',
  })

  const guidance = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
  expect(guidance).toContain('<!-- disabled: "Scope and compatibility" -->')
  expect(guidance).not.toContain('Trace callers')
})

test('sync checks guidance, scope receipts, cache files, state ignore and the lock', () => {
  const cwd = fixture()
  success(cwd, 'init')
  put(cwd, 'catalog/review/1.0.0.md', '## Review\n\nCheck the pinned source.\n')
  mkdirSync(join(cwd, 'api'))
  success(cwd, 'source', 'add', 'team', './catalog')
  success(cwd, 'add', 'team/review', '--path', 'api')

  const cache = '.atlas/cache'

  const cachedFile = readdirSync(join(cwd, cache)).find((name) =>
    name.endsWith('.md'),
  )

  expect(cachedFile).toBeDefined()
  for (const path of [
    'api/AGENTS.md',
    '.atlas/scope-installs.json',
    'atlas.lock.json',
    '.atlas/.gitignore',
    `${cache}/.gitignore`,
    `${cache}/${cachedFile}`,
  ])
    rmSync(join(cwd, path))

  const body = '# Legacy guidance\n'
  const hash = createHash('sha256').update(body).digest('hex')

  put(
    cwd,
    '.atlas/AGENTS.md',
    `<!-- atlas-generated: sha256=${hash} -->\n${body}`,
  )

  const changes = checkThenApply(cwd)
  expect(changes).toContainEqual({ path: '.atlas/AGENTS.md', action: 'delete' })
  for (const path of [
    'api/AGENTS.md',
    '.atlas/scope-installs.json',
    'atlas.lock.json',
    '.atlas/.gitignore',
    `${cache}/.gitignore`,
    `${cache}/${cachedFile}`,
  ])
    expect(changes).toContainEqual({ path, action: 'create' })
})

test('sync checks an interrupted skill journal, missing cache and a skill copy', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'claude')
  const source = join(cwd, 'review-check/SKILL.md')
  const original = readFileSync(source, 'utf8')
  writeFileSync(source, original + '\nInterrupted update.\n')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  writeFileSync(source, original)

  const cache = '.atlas/skill-cache'

  const lock = JSON.parse(
    readFileSync(join(cwd, 'atlas.skills.lock.json'), 'utf8'),
  )

  const bundle = lock.skills['review-check'].cache + '.md'
  rmSync(join(cwd, cache, bundle))
  rmSync(join(cwd, cache, '.gitignore'))

  const recovery = checkThenApply(cwd)

  expect(recovery).toContainEqual({
    path: `${cache}/${bundle}`,
    action: 'create',
  })

  expect(
    recovery.some(
      ({ path, action }) =>
        path.startsWith('.atlas/skill-transactions/') && action === 'delete',
    ),
  ).toBe(true)

  expect(
    recovery.some(
      ({ path, action }) =>
        path.endsWith('/staged/SKILL.md') && action === 'delete',
    ),
  ).toBe(true)

  rmSync(join(cwd, '.claude/skills/review-check'), { recursive: true })
  const reinstall = checkThenApply(cwd)

  expect(reinstall).toContainEqual({
    path: '.claude/skills/review-check/SKILL.md',
    action: 'create',
  })

  expect(reinstall).toContainEqual({
    path: '.atlas/skill-installs.json',
    action: 'change',
  })
})

test('sync checks a stale write lock and abandoned claims', async () => {
  const cwd = fixture()
  success(cwd, 'init')
  const processThatExited = Bun.spawn([process.execPath, '-e', ''])
  expect(await processThatExited.exited).toBe(0)

  const owner = JSON.stringify({
    pid: processThatExited.pid,
    host: hostname(),
    started: new Date().toISOString(),
  })

  const stale = '.atlas/.write-lock/owner.json'

  const aside =
    '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000000/claim-1.json'

  put(cwd, stale, owner)
  put(cwd, aside, owner)

  expect(checkThenApply(cwd)).toEqual([
    { path: aside, action: 'delete' },
    { path: stale, action: 'delete' },
  ])
})

test('a skill failure takes precedence over the changes sync can still plan', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'claude')
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })
  rmSync(join(cwd, 'review-check'), { recursive: true })
  put(cwd, '.atlas/rules/team.md', 'A pending rule.\n')

  const before = files(cwd)
  const failed = run(cwd, 'sync', '--check', '--diff', '--json')

  expect(failed.code).toBe(1)
  expect(failed.stderr).toContain('Skill "review-check" did not sync')

  expect(JSON.parse(failed.stdout)).toEqual({
    status: 'failed',
    changes: [{ path: 'AGENTS.md', action: 'change' }],
  })

  expect(files(cwd)).toEqual(before)
})

test('sync keeps usage errors and reconciliation failures distinct from pending changes', () => {
  const cwd = fixture()

  for (const args of [
    ['--json'],
    ['--diff-text'],
    ['--dry-run', '--check'],
    ['--dry-run', '--diff'],
  ]) {
    const rejected = run(cwd, 'sync', ...args)
    expect(rejected.code).toBe(2)
    expect(rejected.stdout).toBe('')
    expect(rejected.stderr).toContain('atlas sync --help')
  }

  success(cwd, 'init')
  put(cwd, 'atlas.json', '{')
  const failed = run(cwd, 'sync', '--check', '--diff', '--json')
  expect(failed.code).toBe(1)
  expect(failed.stdout).toBe('')
  expect(failed.stderr).toContain('atlas.json')
})
