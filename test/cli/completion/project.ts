import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { guidanceDigest, writeCachedPack } from '../../../src/lock/index.ts'
import { cliSupport } from '../../support/index.ts'

const { fixture } = cliSupport

export function completionProject() {
  const cwd = fixture()
  const commit = 'a'.repeat(40)
  const markdown = '# Remote cached pack\n\nCached description.\n'

  const remote = {
    version: '1.3.0',
    source: 'github:acme/packs:',
    commit,
    sha256: guidanceDigest(markdown),
  }

  const cache = join(cwd, '.atlas', 'cache')

  mkdirSync(join(cwd, '.atlas'))
  writeCachedPack(cache, remote, markdown)

  writeFileSync(
    join(cwd, 'atlas.lock.json'),
    JSON.stringify({
      schema: 1,
      packs: { 'remote/cached': remote },
      scopes: {
        'apps/web': {
          packs: {
            'remote/lock-only': {
              ...remote,
              version: '2.0.0',
              sha256: 'b'.repeat(64),
            },
          },
        },
      },
    }),
  )

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      schema: 2,
      packs: {
        core: '1.2.0',
        'team/review': { version: '2.0.0', sha256: 'c'.repeat(64) },
      },
      scopes: {
        'apps/web': { packs: { react: '1.0.0' } },
        'apps/mobile client': { packs: {} },
      },
      sources: {
        remote: { repo: 'acme/packs', ref: commit },
        team: './catalog',
      },
    }),
  )

  for (const name of ['review', 'plain']) {
    const folder = join(cwd, 'catalog', name)

    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '1.0.0.md'), '# Legacy\n')

    writeFileSync(
      join(folder, '2.0.0.json'),
      JSON.stringify({
        schema: 1,
        name,
        version: '2.0.0',
        description: `Local ${name} description.`,
        resources: [
          {
            kind: name === 'review' ? 'skill' : 'instructions',
            path: 'pack.md',
          },
        ],
      }),
    )
  }

  return cwd
}
