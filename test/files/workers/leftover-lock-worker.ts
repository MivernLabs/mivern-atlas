import * as fs from 'node:fs'
import { dirname, join } from 'node:path'
import { mock } from 'bun:test'

// Runs a write command in a separate process so tests can refuse leftover
// deletes, inject late leftovers between the two locks, or fault fileIdentity.
const [mode, lock, signals] = process.argv.slice(2) as [string, string, string]

const state = dirname(lock)
const project = dirname(state)
const { mkdirSync, unlinkSync, writeFileSync } = fs

const mark = (name: string) => fs.writeFileSync(join(signals, name), '')

const refused = (code: string, call: string, path: string) =>
  Object.assign(
    new Error(`${code}: operation not permitted, ${call} '${path}'`),
    { code },
  )

const readLines = (name: string) => {
  const path = join(signals, name)

  if (!fs.existsSync(path)) return []

  return fs
    .readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
}

const samePath = (left: string, right: string) => {
  if (left === right) return true

  try {
    return fs.realpathSync(left) === fs.realpathSync(right)
  } catch {
    return false
  }
}

const busyTargets = readLines('busy-target')
const identityTargets = readLines('identity-target')

const identityMode =
  mode === 'sync-identity-fails-once' || mode === 'sync-reused-identity'

let lateCreated = false
let identityChecks = 0

if (identityMode) {
  const realIdentity = await import('../../../src/files/file-identity.ts')
  const { fileIdentity: readFileIdentity } = realIdentity

  mock.module('../../../src/files/file-identity.ts', () => ({
    ...realIdentity,
    fileIdentity(path: string) {
      if (identityTargets.some((target) => samePath(path, target))) {
        if (mode === 'sync-reused-identity') return 'reused-file-identity'

        if (mode === 'sync-identity-fails-once' && ++identityChecks === 1)
          throw refused('EPERM', 'fileIdentity', path)
      }

      return readFileIdentity(path)
    },
  }))
}

mock.module('node:fs', () => ({
  ...fs,
  mkdirSync(path: string, ...rest: unknown[]) {
    const result = (mkdirSync as (...args: unknown[]) => unknown)(path, ...rest)

    // SkillState.withWrite creates the state folder right before taking the
    // second lock while the first lock is held.
    if (!lateCreated && samePath(path, state) && fs.existsSync(lock)) {
      lateCreated = true

      const firstPath = join(signals, 'first-leftover')

      if (fs.existsSync(firstPath)) {
        const first = fs.readFileSync(firstPath, 'utf8')

        if (!fs.existsSync(first)) mark('first-cleaned')
      }

      const latePath = join(signals, 'late-leftover')

      if (fs.existsSync(latePath)) {
        const { folders, owner } = JSON.parse(
          fs.readFileSync(latePath, 'utf8'),
        ) as { folders: string[]; owner: string }

        for (const folder of folders) {
          mkdirSync(folder)
          writeFileSync(join(folder, 'owner.json'), owner)
        }
      }
    }

    return result
  },
  unlinkSync(path: string) {
    if (busyTargets.some((target) => samePath(path, target)))
      throw refused('EPERM', 'unlink', path)

    unlinkSync(path)
  },
}))

try {
  if (
    mode === 'sync-denied-leftover-delete' ||
    mode === 'sync-identity-fails-once' ||
    mode === 'sync-reused-identity'
  ) {
    const { createProject, syncProject } =
      await import('../../../src/project/index.ts')

    await syncProject(createProject(project))
    process.stdout.write('synced\n')
  } else if (mode === 'update-denied-leftover-delete') {
    const { createProject, updatePacks } =
      await import('../../../src/project/index.ts')

    await updatePacks(createProject(project))
    process.stdout.write('updated\n')
  } else if (mode === 'skill-remove-denied-leftover-delete') {
    const { removeSkill } = await import('../../../src/skills/index.ts')

    await removeSkill(project, 'missing', { scope: 'project', flags: '' })
    process.stdout.write('removed\n')
  } else {
    throw new Error(`Unknown leftover-lock worker mode: ${mode}`)
  }
} catch (error) {
  process.stdout.write(`${String(error)}\n`)
}
