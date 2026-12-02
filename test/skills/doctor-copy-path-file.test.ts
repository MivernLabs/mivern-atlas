import {
  existsSync,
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
  successWithWarnings,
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

test('doctor warns with the sync retirement note for a file at a retiring copy', () => {
  const { cwd, root, copy } = installedCopy('project')
  selectProjectHosts(cwd, ['codex'])
  renameSync(copy, join(root, 'copy-aside'))
  writeFileSync(copy, content)

  const doctor = run(cwd, 'doctor')
  const sync = successWithWarnings(cwd, 'sync')

  const note = sync.stderr
    .trim()
    .split('\n', 1)[0]!
    .replace(/^\S+\s+/, '')

  expect(note).toStartWith(`Left recorded skill copy at ${shownPath(copy)}`)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(note)
  expect(readFileSync(copy, 'utf8')).toBe(content)
})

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
