import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { installSkillLines, removeSkill } from '../../src/skills/index.ts'
import { type Journal } from '../../src/skills/transactions/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill } = skillsSupport

test.each(process.platform === 'win32' ? ['file'] : ['file', 'directory'])(
  'a journal update reports an fsync failure on the %s',
  async (target) => {
    const cwd = fixture()
    localSkill(cwd)

    const failure = Object.assign(new Error('EIO: fsync failed'), {
      code: 'EIO',
    })

    const fsync = fs.fsyncSync
    let armed = false

    const sync = spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      if (
        armed &&
        fs.fstatSync(fd).isDirectory() === (target === 'directory')
      ) {
        armed = false
        throw failure
      }

      fsync(fd)
    })

    try {
      await expect(
        installSkillLines(
          cwd,
          './review-check',
          { scope: 'project', flags: '', hosts: ['codex'] },
          undefined,
          {
            afterStaging() {
              armed = true
            },
          },
        ),
      ).rejects.toBe(failure)
    } finally {
      sync.mockRestore()
    }

    expect(fs.readdirSync(join(cwd, '.atlas', 'skill-transactions'))).toEqual(
      [],
    )

    expect(fs.readdirSync(join(cwd, '.agents', 'skills'))).toEqual([])
  },
)

test('an install reports a cleanup failure after the original error', async () => {
  const cwd = fixture()
  localSkill(cwd)
  const original = new Error('EIO: journal write failed')
  const cleanup = new Error('EACCES: cannot remove staging')
  const rmdir = spyOn(fs, 'rmdirSync')

  try {
    await expect(
      installSkillLines(
        cwd,
        './review-check',
        { scope: 'project', flags: '', hosts: ['codex'] },
        undefined,
        {
          afterStaging() {
            rmdir.mockImplementationOnce(() => {
              throw cleanup
            })

            throw original
          },
        },
      ),
    ).rejects.toThrow(
      'EIO: journal write failed\nSkill cleanup failed. EACCES: cannot remove staging',
    )
  } finally {
    rmdir.mockRestore()
  }
})

test('a failed removal journal flush keeps the in-memory record equal to disk', async () => {
  const cwd = fixture()
  localSkill(cwd)

  const options = { scope: 'project' as const, flags: '' }

  await installSkillLines(cwd, './review-check', {
    ...options,
    hosts: ['codex'],
  })

  const failure = Object.assign(new Error('EIO: fsync failed'), { code: 'EIO' })
  const fsync = fs.fsyncSync
  let journal: Journal | undefined
  let armed = false

  const sync = spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
    if (armed && fs.fstatSync(fd).isFile()) throw failure

    fsync(fd)
  })

  try {
    await expect(
      removeSkill(cwd, 'review-check', options, {
        afterJournal(entry) {
          journal = entry
        },
        afterWrite() {
          // An editor can replace a file with identical bytes. Removal
          // refreshes the recorded tree before it moves the copy.
          const installed = join(
            cwd,
            '.agents',
            'skills',
            'review-check',
            'SKILL.md',
          )

          const replacement = join(cwd, 'replacement.md')
          fs.copyFileSync(installed, replacement)
          fs.renameSync(replacement, installed)
          armed = true
        },
      }),
    ).rejects.toBe(failure)
  } finally {
    sync.mockRestore()
  }

  expect(JSON.stringify(journal!.transaction) + '\n').toBe(
    fs.readFileSync(journal!.record, 'utf8'),
  )
})
