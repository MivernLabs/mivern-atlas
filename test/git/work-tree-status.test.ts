import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { gitWorkTreeStatus } from '../../src/git/index.ts'
import { directory, test } from '../support/homes.ts'

test.skipIf(process.platform === 'win32')(
  'a Git probe that starts and times out leaves work tree status unknown',
  () => {
    const root = directory('atlas-work-tree-')
    const bin = directory('atlas-work-tree-bin-')

    writeFileSync(
      join(bin, 'git'),
      '#!/bin/sh\nprintf started > git-started\nexec /bin/sleep 10\n',
      { mode: 0o755 },
    )

    const start = performance.now()

    const status = gitWorkTreeStatus({
      root,
      cwd: root,
      search: { path: bin, timeout: 250 },
    })

    expect(existsSync(join(root, 'git-started'))).toBe(true)
    expect(status).toEqual({ kind: 'unknown' })
    expect(performance.now() - start).toBeLessThan(5000)
  },
)
