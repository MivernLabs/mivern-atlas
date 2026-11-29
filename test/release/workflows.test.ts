import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'

type Step = {
  uses?: string
  run?: string
  if?: string
  'continue-on-error'?: boolean
  with?: Record<string, unknown>
}

type Job = {
  uses?: string
  with?: Record<string, string>
  secrets?: Record<string, string> | 'inherit'
  outputs?: Record<string, string>
  steps?: Step[]
}

type Workflow = {
  env?: Record<string, string>
  on: { workflow_call?: { secrets?: Record<string, { required?: boolean }> } }
  jobs: Record<string, Job>
}

const workflows = join(import.meta.dir, '../../.github/workflows')

function workflow(name: string): { text: string; parsed: Workflow } {
  const text = readFileSync(join(workflows, name), 'utf8')

  return { text, parsed: Bun.YAML.parse(text) as Workflow }
}

const release = workflow('release.yml')
const signing = workflow('sign-macos.yml')

function job(name: string): Job {
  const found = release.parsed.jobs[name]

  if (found === undefined) throw new Error(`release.yml has no ${name} job.`)

  return found
}

test('release.yml passes every secret that sign-macos.yml reads, by name', () => {
  const read = new Set(
    [...signing.text.matchAll(/\bsecrets\.([A-Z0-9_]+)/g)].flatMap(
      ([, name]) => (name === undefined ? [] : [name]),
    ),
  )

  const declared = signing.parsed.on.workflow_call?.secrets ?? {}
  const call = job('sign-macos')

  expect(read.size).toBe(6)
  expect(call.uses).toBe('./.github/workflows/sign-macos.yml')

  // secrets: inherit would also pass DOCS_DISPATCH_TOKEN.
  expect(call.secrets).not.toBe('inherit')

  const passed = call.secrets === 'inherit' ? {} : (call.secrets ?? {})

  expect(Object.keys(declared).sort()).toEqual([...read].sort())
  expect(Object.keys(passed).sort()).toEqual([...read].sort())

  for (const name of read) {
    expect(declared[name]?.required).toBe(true)
    expect(passed[name]).toBe(`\${{ secrets.${name} }}`)
  }
})

test('release.yml names the release Node version once', () => {
  const version = release.parsed.env?.RELEASE_NODE_VERSION

  expect(version).toMatch(/^\d+\.\d+\.\d+$/)
  expect(release.text.split(`'${version}'`)).toHaveLength(2)

  expect(job('plan').outputs?.['node-version']).toBe(
    '${{ env.RELEASE_NODE_VERSION }}',
  )

  expect(job('sign-macos').with?.['node-version']).toBe(
    '${{ needs.plan.outputs.node-version }}',
  )
})

test('the draft job saves draft-assets once, before draft.sh can change the draft', () => {
  const isDraftAssets = (step: Step, action: string) =>
    step.uses?.startsWith(`actions/${action}-artifact@`) === true &&
    step.with?.name === 'draft-assets'

  const writers = Object.entries(release.parsed.jobs).filter(([, { steps }]) =>
    (steps ?? []).some((step) => isDraftAssets(step, 'upload')),
  )

  expect(writers.map(([name]) => name)).toEqual(['draft'])

  const steps = job('draft').steps ?? []

  const backup = steps.findIndex(
    (step) => step.run === 'bash scripts/release/draft-backup.sh',
  )

  const download = steps.findIndex((step) => isDraftAssets(step, 'download'))
  const upload = steps.findIndex((step) => isDraftAssets(step, 'upload'))

  const draft = steps.findIndex(
    (step) => step.run === 'bash scripts/release/draft.sh',
  )

  expect(backup).toBeGreaterThanOrEqual(0)
  expect(download).toBeGreaterThan(backup)
  expect(upload).toBeGreaterThan(backup)
  expect(draft).toBeGreaterThan(Math.max(download, upload))

  // A failed download must stop the job rather than fall back to new bytes.
  expect(steps[download]?.['continue-on-error']).toBeUndefined()

  expect(steps[download]?.if).toBe(
    "${{ steps.backup.outputs.backup == 'saved' }}",
  )

  expect(steps[download]?.with?.path).toBe('dist/saved-draft')

  expect(steps[upload]?.if).toBe("${{ steps.backup.outputs.backup == 'new' }}")
  expect(steps[upload]?.with?.overwrite).toBe(false)
  expect(steps[upload]?.with?.path).toBe('dist/release/*')
})

test('the release job checks the draft against the draft manifest before it publishes the draft', () => {
  const steps = job('release').steps ?? []

  const manifest = steps.findIndex(
    (step) =>
      step.uses?.startsWith('actions/download-artifact@') === true &&
      step.with?.name === 'draft-manifest',
  )

  const finish = steps.findIndex(
    (step) => step.run === 'bash scripts/release/finish-release.sh',
  )

  expect(manifest).toBeGreaterThanOrEqual(0)
  expect(steps[manifest]?.with?.path).toBe('dist')
  expect(finish).toBeGreaterThan(manifest)
})

test('prepare checks the signed macOS binaries on a tag run', () => {
  const runs = (job('prepare').steps ?? []).map((step) => [step.if, step.run])

  expect(runs).toContainEqual([
    "${{ github.event_name == 'push' }}",
    'bun scripts/release/prepare.ts --signed dist/signed',
  ])
})

test('every artifact a rerun reads outlasts the 30-day rerun window', () => {
  const uploads = [release, signing].flatMap(({ parsed }) =>
    Object.values(parsed.jobs).flatMap(({ steps }) =>
      (steps ?? []).filter((step) =>
        step.uses?.startsWith('actions/upload-artifact@'),
      ),
    ),
  )

  const retention = Object.fromEntries(
    uploads.map((step) => [step.with?.name, step.with?.['retention-days']]),
  )

  expect(retention).toEqual({
    'release-notes': 90,
    'binary-${{ matrix.name }}': 90,
    'release-assets': 90,
    'draft-assets': 90,
    'draft-tarballs': 90,
    'draft-manifest': 90,
    'signed-binary-${{ matrix.name }}': 90,
  })
})
