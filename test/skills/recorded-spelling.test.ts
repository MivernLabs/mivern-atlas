import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { withGithubSignal } from '../../src/github/index.ts'
import { recordedSpelling } from '../../src/skills/sources.ts'
import { fixture, removeFixtures } from '../support/cli.ts'

afterEach(removeFixtures)

// The recorded pack request names a source that is gone, so loading it fails
// and recordedSpelling falls back to the new request unless Ctrl+C aborted.
function respell(root: string) {
  mkdirSync(join(root, 'catalog/review'), { recursive: true })

  const next = { request: 'team/review@2.0.0', hosts: [] }

  return recordedSpelling(
    {
      selections: { review: { request: 'gone/review@1.0.0', hosts: [] } },
      pins: {
        review: {
          source: 'path:./catalog/review',
          sha256: '0'.repeat(64),
          cache: 'review',
          selection: 'gone/review@1.0.0',
        },
      },
    },
    {
      name: 'review',
      skill: { files: [], source: 'catalog:./catalog:review' },
      next,
      options: { scope: 'project' },
      root,
      scope: { written: root, resolved: root },
    },
  )
}

test('records the new request when the recorded source is gone', async () => {
  const root = fixture()
  const controller = new AbortController()

  const respelled = await withGithubSignal(controller.signal, () =>
    respell(root),
  )

  expect(respelled?.selection.request).toBe('team/review@2.0.0')
})

test('stops on Ctrl+C instead of falling back to the new request', async () => {
  const root = fixture()
  const controller = new AbortController()
  controller.abort()

  const respelled = withGithubSignal(controller.signal, () => respell(root))

  await expect(respelled).rejects.toBe(controller.signal.reason)
})
