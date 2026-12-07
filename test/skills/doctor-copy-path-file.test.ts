import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const {
  installedCopy,
  instructions,
  interrupt,
  run,
  selectProjectHosts,
  success,
  expectNoOutput,
} = skillsSupport

const content = 'Keep this file.\n'

test('doctor checks the selected host at a physical path recorded for another host', () => {
  const { cwd, root, flags, copy, records } = installedCopy('user', true)
  mkdirSync(join(root, '.codex'))
  const manifest = JSON.parse(readFileSync(records[0]!, 'utf8'))
  manifest.skills['review-check'].hosts = ['codex']
  writeFileSync(records[0]!, JSON.stringify(manifest))
  renameSync(copy, join(root, 'copy-aside'))
  writeFileSync(copy, content)

  const message = `A file occupies the recorded skill copy path ${shownPath(copy)}. Move the file aside. Then run atlas sync --scope user --home ${shellArgument(root)}.`
  const sync = run(cwd, 'sync', ...flags)
  const doctor = run(cwd, 'doctor', ...flags)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout.split(message)).toHaveLength(2)
  expect(readFileSync(copy, 'utf8')).toBe(content)
})

test.each([
  ['sync', ['sync'], 'Dropped', 'left'],
  ['sync dry run', ['sync', '--dry-run'], 'Would drop', 'leave'],
  ['doctor', ['doctor'], 'atlas sync drops', 'leaves'],
] as const)(
  '%s leaves a file at a retired copy path without a delete command',
  (name, args, drop, leave) => {
    const { cwd, root, copy, records } = installedCopy('project')

    success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'claude',
      '--host',
      'codex',
    )

    selectProjectHosts(cwd, ['codex'])
    renameSync(copy, join(root, 'copy-aside'))
    writeFileSync(copy, content)

    const installs = records[2]!
    const before = readFileSync(installs, 'utf8')
    const result = run(cwd, ...args)

    expect(result.code).toBe(0)
    expectNoOutput(result, 'To delete')
    expectNoOutput(result, 'rm -r')
    expectNoOutput(result, 'Remove-Item')

    expect(result.stdout + result.stderr).toContain(
      `${drop} the retired skill install record and ${leave} the file at ${shownPath(copy)} in place.`,
    )

    expect(readFileSync(copy, 'utf8')).toBe(content)

    expect(
      readFileSync(join(root, '.agents/skills/review-check/SKILL.md'), 'utf8'),
    ).toBe(instructions)

    const after = readFileSync(installs, 'utf8')

    if (name === 'sync') {
      expect(JSON.parse(after).skills['review-check']).toEqual([
        expect.objectContaining({ requested: '.agents/skills/review-check' }),
      ])
    } else {
      expect(after).toBe(before)
    }
  },
)

function expectNoRetiredEntryDelete(
  cwd: string,
  copy: string,
  kind: 'file' | 'entry',
  flags: string[] = [],
) {
  for (const args of [['doctor'], ['sync', '--dry-run'], ['sync']]) {
    const result = run(cwd, ...args, ...flags)
    expect(result.code).toBe(0)
    expectNoOutput(result, 'To delete')

    expect(result.stdout + result.stderr).toContain(
      `the ${kind} at ${shownPath(copy)} in place.`,
    )
  }
}

test('sync, its dry run and doctor give no delete command for a retired user file', () => {
  const { cwd, root, flags, copy, records } = installedCopy('user')
  const profile = join(root, '.atlas/atlas.json')
  const config = JSON.parse(readFileSync(profile, 'utf8'))

  writeFileSync(
    profile,
    JSON.stringify({ ...config, hosts: ['claude', 'codex'] }),
  )

  success(cwd, 'sync', ...flags)

  const selection = records[0]!
  const manifest = JSON.parse(readFileSync(selection, 'utf8'))
  manifest.skills['review-check'].hosts = ['codex']
  writeFileSync(selection, JSON.stringify(manifest))
  renameSync(copy, join(root, 'copy-aside'))
  writeFileSync(copy, content)

  expectNoRetiredEntryDelete(cwd, copy, 'file', flags)
  expect(readFileSync(copy, 'utf8')).toBe(content)
})

test.skipIf(process.platform === 'win32' || !Bun.which('mkfifo'))(
  'sync, its dry run and doctor give no delete command for a retired FIFO',
  () => {
    const { cwd, root, copy } = installedCopy('project')
    selectProjectHosts(cwd, ['codex'])
    renameSync(copy, join(root, 'copy-aside'))

    expect(
      Bun.spawnSync(['mkfifo', copy], { env: childEnvironment({}) }).exitCode,
    ).toBe(0)

    expect(lstatSync(copy).isFIFO()).toBe(true)

    const target = join(root, '.agents/skills/review-check')
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)

    const blocked = run(cwd, 'doctor')
    expect(blocked.code).toBe(1)

    expect(blocked.stdout).toContain(
      `An entry occupies the retired skill copy path ${shownPath(copy)}.`,
    )

    expectNoOutput(blocked, 'To delete')
    renameSync(target, join(root, 'target-aside'))

    expectNoRetiredEntryDelete(cwd, copy, 'entry')
    expect(lstatSync(copy).isFIFO()).toBe(true)
  },
)

test('doctor omits the retry for new and respelled destinations when another journal stops sync', () => {
  const { cwd, root, flags, base, host, copy, records, transactions } =
    installedCopy('user')

  mkdirSync(join(root, '.codex'))
  const manifest = JSON.parse(readFileSync(records[0]!, 'utf8'))
  manifest.skills['review-check'].hosts = ['claude', 'codex']
  writeFileSync(records[0]!, JSON.stringify(manifest))

  mkdirSync(join(cwd, 'interrupted'))

  writeFileSync(
    join(cwd, 'interrupted/SKILL.md'),
    instructions.replace('review-check', 'interrupted'),
  )

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./interrupted", { scope: "user", home: ${JSON.stringify(root)}, hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
    root,
  )

  const [journal] = readdirSync(transactions)

  const { staging } = JSON.parse(
    readFileSync(join(transactions, journal!), 'utf8'),
  )

  const stage = join(root, staging)
  const stageAside = join(root, 'stage-aside')
  renameSync(stage, stageAside)
  symlinkSync(stageAside, stage, 'dir')

  renameSync(copy, join(root, 'copy-aside'))

  if (existsSync(join(base, '..', 'Skills')))
    renameSync(base, join(host, 'Skills'))

  const recorded = join(realpathSync(base), 'review-check')
  writeFileSync(recorded, content)
  const unrecorded = join(root, '.agents/skills/review-check')
  writeFileSync(unrecorded, content)

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

  for (const path of [recorded, unrecorded]) {
    const row = doctor.stdout
      .split('\n')
      .find((line) => line.includes(`skill copy path ${shownPath(path)}.`))

    expect(row).toEndWith('Move the file aside.')
  }
})
