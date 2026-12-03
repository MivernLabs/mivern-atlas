import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interrupt, interruptRemoval, instructions } =
  skillsSupport

function interruptedStaging(
  kind: 'install' | 'removal',
  hook: 'afterStaging' | 'afterWrite' = 'afterStaging',
) {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  if (kind === 'install') {
    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
    )
  } else {
    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    interruptRemoval(cwd, hook)
  }

  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  const staging = join(base, stage!)
  renameSync(staging, join(cwd, 'original-staging'))

  const records = join(
    cwd,
    '.atlas',
    kind === 'install' ? 'skill-transactions' : 'skill-removals',
  )

  return { cwd, staging, records, copy: join(base, 'review-check') }
}

function replaceStaging(
  entry: 'file' | 'link' | 'folder',
  hook: 'afterStaging' | 'afterWrite',
) {
  const interrupted = interruptedStaging('removal', hook)
  const { cwd, staging } = interrupted
  const target = join(cwd, 'mine')
  const contents = 'My notes.\n'

  if (entry === 'file') writeFileSync(staging, contents)

  if (entry === 'link') {
    mkdirSync(join(target, 'previous'), { recursive: true })
    writeFileSync(join(target, 'previous/SKILL.md'), instructions)
    symlinkSync(target, staging, 'dir')
  }

  if (entry === 'folder') {
    mkdirSync(staging)
    writeFileSync(join(staging, 'notes.md'), contents)
  }

  return { ...interrupted, target, contents }
}

const commands = ['sync', 'dry run', 'doctor'] as const

test.each(commands)(
  '%s leaves a file at an unstarted removal staging path',
  (command) => {
    const { cwd, staging, contents, records, copy } = replaceStaging(
      'file',
      'afterStaging',
    )

    const args = command === 'dry run' ? ['sync', '--dry-run'] : [command]
    const result = run(cwd, ...args)
    const output = result.stdout + result.stderr
    expect(result.code).toBe(0)
    expect(output).not.toMatch(/To delete|rm -r|Remove-Item/)
    expect(readFileSync(staging, 'utf8')).toBe(contents)

    if (command === 'sync') {
      expect(output).toContain(
        `Discarded the record of an interrupted removal that had not started at ${shownPath(copy)}. Left the file at ${shownPath(staging)} in place.`,
      )

      expect(readdirSync(records)).toEqual([])
    } else {
      expect(readdirSync(records)).toHaveLength(1)

      expect(output).toContain(
        command === 'doctor'
          ? 'atlas sync drops this record and leaves this file.'
          : `Would discard the record of an interrupted removal that had not started at ${shownPath(copy)}. Would leave the file at ${shownPath(staging)} in place.`,
      )
    }
  },
)

test.each([
  ['link', 'afterStaging'],
  ['folder', 'afterStaging'],
  ['folder', 'afterWrite'],
] as const)('recovery leaves a replacement %s after %s', (entry, hook) => {
  const { cwd, staging, target, contents, records } = replaceStaging(
    entry,
    hook,
  )

  const deleteCommand =
    entry === 'link' ? linkDeleteCommand(staging) : folderDeleteCommand(staging)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    `atlas sync drops this record and leaves this ${entry}.`,
  )

  expect(doctor.stdout).not.toContain(deleteCommand)

  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stderr).toContain(`Would leave the ${entry}`)
  expect(preview.stderr).not.toContain(deleteCommand)
  expect(readdirSync(records)).toHaveLength(1)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(`Left the ${entry}`)
  expect(sync.stderr).not.toContain(deleteCommand)
  expect(readdirSync(records)).toEqual([])

  if (entry === 'link') {
    expect(readlinkSync(staging)).toBe(target)
    expect(sync.stdout + sync.stderr).not.toContain('previous')
    expect(sync.stdout + sync.stderr).not.toContain(shownPath(target))

    expect(readFileSync(join(target, 'previous/SKILL.md'), 'utf8')).toBe(
      instructions,
    )
  } else {
    expect(readFileSync(join(staging, 'notes.md'), 'utf8')).toBe(contents)
  }
})

test.each(['file', 'link'] as const)(
  'recovery leaves a %s at the staging path of an unstarted install',
  (entry) => {
    const { cwd, staging, records, copy } = interruptedStaging('install')
    const target = join(cwd, 'link-target')
    const contents = 'My notes.\n'

    if (entry === 'file') {
      writeFileSync(staging, contents)
    } else {
      mkdirSync(target)
      symlinkSync(target, staging, 'dir')
    }

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toContain(
      `atlas sync drops this record and leaves this ${entry}.`,
    )

    expect(doctor.stdout).not.toContain('To delete')

    const preview = run(cwd, 'sync', '--dry-run')
    expect(preview.code).toBe(0)

    expect(preview.stderr).toContain(
      `Would discard the record of an interrupted install at ${shownPath(copy)}. Would leave the ${entry} at ${shownPath(staging)} in place.`,
    )

    expect(preview.stderr).not.toContain('To delete')
    expect(readdirSync(records)).toHaveLength(1)

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)

    expect(sync.stderr).toContain(
      `Discarded the record of an interrupted install at ${shownPath(copy)}. Left the ${entry} at ${shownPath(staging)} in place.`,
    )

    expect(sync.stderr).not.toContain('To delete')
    expect(readdirSync(records)).toEqual([])

    if (entry === 'file') {
      expect(readFileSync(staging, 'utf8')).toBe(contents)
    } else {
      expect(readlinkSync(staging)).toBe(target)
    }
  },
)

test.skipIf(process.platform === 'win32')(
  'recovery leaves a FIFO at the staging path',
  () => {
    const { cwd, staging, records } = interruptedStaging('removal')
    execFileSync('mkfifo', [staging])

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)
    expect(doctor.stdout).toContain('Another entry occupies the staging path')

    expect(doctor.stdout).toContain(
      'atlas sync drops this record and leaves this entry.',
    )

    expect(doctor.stdout).not.toContain('To delete')

    const preview = run(cwd, 'sync', '--dry-run')
    expect(preview.code).toBe(0)

    expect(preview.stderr).toContain(
      `Would leave the entry at ${shownPath(staging)} in place.`,
    )

    expect(preview.stderr).not.toContain('To delete')
    expect(readdirSync(records)).toHaveLength(1)

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)

    expect(sync.stderr).toContain(
      `Left the entry at ${shownPath(staging)} in place.`,
    )

    expect(sync.stderr).not.toContain('To delete')
    expect(readdirSync(records)).toEqual([])
    expect(lstatSync(staging).isFIFO()).toBe(true)
  },
)

test('recovery leaves a broken link at the staging path', () => {
  const { cwd, staging, records } = interruptedStaging('removal')
  const missing = join(cwd, 'missing')
  symlinkSync(missing, staging, 'dir')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    'atlas sync drops this record and leaves this link.',
  )

  expect(doctor.stdout).not.toContain('To delete')

  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)

  expect(preview.stderr).toContain(
    `Would leave the link at ${shownPath(staging)} in place.`,
  )

  expect(preview.stderr).not.toContain('To delete')
  expect(readdirSync(records)).toHaveLength(1)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Left the link at ${shownPath(staging)} in place.`,
  )

  expect(sync.stderr).not.toContain('To delete')
  expect(readdirSync(records)).toEqual([])
  expect(readlinkSync(staging)).toBe(missing)
})

test.each(['file', 'link'] as const)(
  'recovery stops when a %s replaces a staging folder with a recorded identity',
  (entry) => {
    const { cwd, staging, records, target, contents } = replaceStaging(
      entry,
      'afterWrite',
    )

    const [record] = readdirSync(records)
    const journal = join(records, record!)
    const before = readFileSync(journal, 'utf8')
    expect(JSON.parse(before).identity).toBeString()

    for (const args of [['doctor'], ['sync', '--dry-run'], ['sync']]) {
      const result = run(cwd, ...args)
      const output = result.stdout + result.stderr
      expect(result.code).toBe(1)

      expect(output).toContain(
        'Unexpected or modified content in skill transaction',
      )

      expect(output).not.toContain('To delete')
      expect(readFileSync(journal, 'utf8')).toBe(before)
    }

    if (entry === 'file') {
      expect(readFileSync(staging, 'utf8')).toBe(contents)
    } else {
      expect(readlinkSync(staging)).toBe(target)
    }
  },
)
