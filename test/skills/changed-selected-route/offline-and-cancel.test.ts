import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  createProject,
  doctorProject,
  syncProject,
} from '../../../src/project/index.ts'
import { withGithubSignal } from '../../../src/github/index.ts'
import { renderLine } from '../../../src/output/index.ts'
import {
  diagnosticRow,
  githubSupport,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'
import { initUserHome, setupCatalogSkill, syncCommand } from './helpers.ts'

const { test } = homesSupport
const { fixture, localSkill, run, success } = skillsSupport

test.each(['project', 'user'] as const)(
  'doctor makes no network request in %s scope when a local catalog alias switches to GitHub',
  async (scope) => {
    const { cwd, root, manifestPath } = setupCatalogSkill(scope)

    rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

    manifest.sources.team = {
      repo: 'mivern/handbook',
      ref: githubSupport.commit,
    }

    writeFileSync(manifestPath, JSON.stringify(manifest))

    const { fetcher, calls } = githubSupport.github({})
    const originalFetch = globalThis.fetch
    globalThis.fetch = fetcher

    try {
      const diagnostics = await doctorProject(
        createProject(cwd, scope, scope === 'user' ? root : undefined),
      )

      expect(calls).toHaveLength(0)

      const offline = diagnostics.find((item) =>
        renderLine(item.message).includes('could not plan skill "notes-check"'),
      )

      expect(offline).toBeDefined()
      expect(offline!.level).toBe('warn')
      expect(offline!.ok).toBe(true)
      expect(renderLine(offline!.message)).toContain('online first.')
    } finally {
      globalThis.fetch = originalFetch
    }
  },
)

test.each(['project', 'user'] as const)(
  'sync --offline makes no network request in %s scope when a local catalog alias switches to GitHub',
  async (scope) => {
    const { cwd, root, manifestPath } = setupCatalogSkill(scope)

    rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

    manifest.sources.team = {
      repo: 'mivern/handbook',
      ref: githubSupport.commit,
    }

    writeFileSync(manifestPath, JSON.stringify(manifest))

    const { fetcher, calls } = githubSupport.github({})
    const originalFetch = globalThis.fetch
    globalThis.fetch = fetcher

    try {
      const report = await syncProject(
        createProject(cwd, scope, scope === 'user' ? root : undefined),
        true,
      )

      expect(calls).toHaveLength(0)

      const failure =
        report.failure?.map((line) => renderLine(line)).join('\n') ?? ''

      expect(failure).toContain(
        'No verified cached copy of skill "notes-check"',
      )

      expect(failure).toContain('online first.')
    } finally {
      globalThis.fetch = originalFetch
    }
  },
)

test('doctor warns offline for an uncached GitHub skill without failing', () => {
  const { cwd, root, flags } = initUserHome(['codex'])
  localSkill(cwd)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...flags)

  const githubSource = 'github:mivern/handbook:review-check'
  const lockPath = join(root, '.atlas/atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  lock.skills['review-check'].source = githubSource
  writeFileSync(lockPath, JSON.stringify(lock))

  const markerPath = join(root, '.agents/skills/review-check/.atlas-skill.json')
  const marker = JSON.parse(readFileSync(markerPath, 'utf8'))
  marker.source = githubSource
  writeFileSync(markerPath, JSON.stringify(marker))

  rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

  const doctor = run(cwd, 'doctor', ...flags)

  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.atlas/atlas.skills.lock.json',
      `Doctor could not plan skill "review-check" offline. No verified cached copy of skill "review-check". Run ${syncCommand('user', root)} online first.\n`,
    ),
  )
})

test('doctor propagates cancellation when the request signal aborts during skill planning', async () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  rmSync(join(cwd, 'review-check'), { recursive: true })
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })

  const controller = new AbortController()
  const reason = new Error('cancelled doctor')
  controller.abort(reason)

  await expect(
    withGithubSignal(controller.signal, () =>
      doctorProject(createProject(cwd)),
    ),
  ).rejects.toBe(reason)
})

test('doctor propagates cancellation on a healthy project when the request signal is already aborted', async () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  const controller = new AbortController()
  const reason = new Error('cancelled healthy doctor')
  controller.abort(reason)

  await expect(
    withGithubSignal(controller.signal, () =>
      doctorProject(createProject(cwd)),
    ),
  ).rejects.toBe(reason)
})
