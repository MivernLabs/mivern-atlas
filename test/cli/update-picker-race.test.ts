import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { removeFixtures } from '../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  sendAfterPrompt,
  snapshotPicks,
} from '../support/cli-picker.ts'
import { updateFixture } from '../support/update-picker.ts'

afterEach(removeFixtures)

const ptyTest = test.skipIf(process.platform === 'win32')

ptyTest(
  'refuses to apply after atlas.json changes while the picker waits',
  async () => {
    const project = updateFixture()
    const before = snapshotPicks(project.cwd)
    const replacement = '{"incomplete":'
    const path = join(project.cwd, 'atlas.json')

    const result = await runPickerPty(project, ['update', '-i'], {
      onFrame: sendAfterPrompt('\r', () => writeFileSync(path, replacement)),
    })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')

    expect(Bun.stripANSI(result.stderr)).toContain(
      'atlas.json changed while the picker was open. Run atlas update -i again.',
    )

    expect(snapshotPicks(project.cwd)).toEqual([
      replacement,
      ...before.slice(1),
    ])

    expect(existsSync(join(project.cwd, '.atlas', '.write-lock'))).toBe(false)
  },
)

ptyTest(
  'rejects an alternate manifest created while the picker is open',
  async () => {
    const project = updateFixture()
    const before = snapshotPicks(project.cwd)
    const alternate = join(project.cwd, '.atlas', 'atlas.json')

    const result = await runPickerPty(project, ['update', '-i'], {
      onFrame: sendAfterPrompt('\r', () =>
        writeFileSync(alternate, before[0]!),
      ),
    })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')

    expect(Bun.stripANSI(result.stderr)).toContain(
      'atlas.json changed while the picker was open. Run atlas update -i again.',
    )

    expect(snapshotPicks(project.cwd)).toEqual(before)
    expect(readFileSync(alternate, 'utf8')).toBe(before[0]!)
  },
)

for (const change of ['removed', 'edited', 'superseded'] as const) {
  ptyTest(
    `rejects a chosen update that was ${change} before Enter`,
    async () => {
      const project = updateFixture()
      const before = snapshotPicks(project.cwd)
      const offered = join(project.cwd, 'catalog', 'notes', '2.0.0.md')

      const result = await runPickerPty(project, ['update', '-i'], {
        onFrame: sendAfterPrompt('2\r', () => {
          if (change === 'removed') renameSync(offered, `${offered}.moved`)
          if (change === 'edited') writeFileSync(offered, '# A changed offer\n')
          if (change === 'superseded')
            writeFileSync(
              join(project.cwd, 'catalog', 'notes', '3.0.0.md'),
              '# A newer offer\n',
            )
        }),
      })

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')

      expect(Bun.stripANSI(result.stderr)).toContain(
        'team/notes changed while the picker was open. Run atlas update -i again.',
      )

      expect(snapshotPicks(project.cwd)).toEqual(before)
      expect(existsSync(join(project.cwd, '.atlas', '.write-lock'))).toBe(false)
    },
  )
}

for (const networkFailure of [false, true]) {
  ptyTest(
    networkFailure
      ? 'preserves a GitHub fetch error during revalidation'
      : 'checks manifest bytes again after resolving the chosen packs',
    async () => {
      const project = pickerFixture()
      const { cwd, home } = project
      const path = join(cwd, 'atlas.json')
      const manifest = JSON.parse(readFileSync(path, 'utf8'))
      const preload = join(home, 'github-race.ts')

      manifest.sources = {
        team: { repo: 'acme/guidance', ref: 'a'.repeat(40) },
      }

      writeFileSync(path, JSON.stringify(manifest) + '\n')

      // Change only formatting once revalidation starts under the write lock.
      writeFileSync(
        preload,
        `
    import { createHash } from 'node:crypto'
    import { appendFileSync, existsSync } from 'node:fs'
    import { join } from 'node:path'
    globalThis.fetch = async (input) => {
      const path = new URL(input).pathname.split('/contents/')[1]
      if (path === 'review') {
        if (existsSync(join(process.cwd(), '.atlas', '.write-lock'))) {
          ${networkFailure ? 'return new Response(null, { status: 503 })' : "appendFileSync(join(process.cwd(), 'atlas.json'), '\\n')"}
        }
        return Response.json(['1.0.0', '1.1.0'].map((version) => ({
          type: 'file', name: version + '.json', path: 'review/' + version + '.json'
        })))
      }
      const version = /review\\/([\\d.]+)\\.json$/.exec(path)?.[1]
      const text = version
        ? JSON.stringify({ schema: 1, name: 'review', version,
            resources: [{ kind: 'instructions', path: 'rules.md' }] })
        : '# Team review\\n'
      const bytes = Buffer.from(text)
      const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex')
      return Response.json({ type: 'file', path, size: bytes.length, encoding: 'base64',
        content: bytes.toString('base64'), sha })
    }
  `,
      )

      const env = { GH_TOKEN: 'fixture-token' }

      const setup = await runPickerPty(project, ['add', 'team/review@1.0.0'], {
        env,
        preload,
      })

      expect(setup.code).toBe(0)
      const before = snapshotPicks(cwd)

      const result = await runPickerPty(project, ['update', '-i'], {
        env,
        preload,
        onFrame: sendAfterPrompt('\r'),
      })

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')

      const stderr = Bun.stripANSI(result.stderr)

      if (networkFailure) {
        expect(stderr).toContain('HTTP 503')
        expect(stderr).not.toContain('changed while the picker was open')
        expect(snapshotPicks(cwd)).toEqual(before)
      } else {
        expect(stderr).toContain(
          'atlas.json changed while the picker was open. Run atlas update -i again.',
        )

        expect(snapshotPicks(cwd)).toEqual([
          before[0] + '\n',
          ...before.slice(1),
        ])
      }
    },
  )
}
