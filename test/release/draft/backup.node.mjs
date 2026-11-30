import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fixture, prepare, runScript } from './fixture.mjs'

function listArtifacts(root, artifacts) {
  writeFileSync(join(root, 'artifacts.json'), JSON.stringify(artifacts))
}

test('reuses the draft-assets backup that an earlier attempt of the run saved', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'new bytes' })

  listArtifacts(root, {
    artifacts: [{ name: 'draft-assets', expired: false }],
  })

  assert.equal(runScript(root, 'draft-backup.sh').output, 'backup=saved\n')
})

test('saves a new backup only from prepared assets that match their checksums', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })

  listArtifacts(root, {
    artifacts: [{ name: 'draft-assets', expired: true }],
  })

  assert.equal(runScript(root, 'draft-backup.sh').output, 'backup=new\n')

  writeFileSync(join(root, 'dist/release/binary'), 'changed')
  runScript(root, 'draft-backup.sh', /computed checksum did NOT match/)
})

test('stops instead of using new bytes when it cannot list the artifacts', (t) => {
  const root = fixture(t)
  prepare(root, { binary: 'abc' })
  listArtifacts(root, { fail: true })

  const { output } = runScript(
    root,
    'draft-backup.sh',
    /Could not check for the draft-assets backup of this run\. Re-run failed jobs\./,
  )

  assert.equal(output, '')
})
