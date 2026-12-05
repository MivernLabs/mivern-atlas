import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { githubFixtureEnvironment } from '../../support/child-environment.ts'
import { guidanceDigest } from '../../../src/lock/index.ts'
import {
  homesSupport,
  shellArgument,
  skillsSupport,
} from '../../support/index.ts'

const { test } = homesSupport
const { cli, fixture, homeFixture, run } = skillsSupport

function profile(name: string) {
  const cwd = fixture()
  const home = join(homeFixture(), name)
  mkdirSync(home)
  const scope = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  return { cwd, home, scope }
}

// Runs a printed step with a decoy HOME so pasting it proves the step acted
// on the --home profile and left HOME untouched.
function paste(cwd: string, command: string, preload?: string) {
  const decoy = homeFixture()
  const extra = preload ? `--preload ${JSON.stringify(preload)} ` : ''
  const atlas = `atlas() { ${JSON.stringify(process.execPath)} ${extra}${JSON.stringify(cli)} "$@"; }`

  const result = Bun.spawnSync(['/bin/sh', '-c', `${atlas}; ${command}`], {
    cwd,
    env: githubFixtureEnvironment(decoy, {
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
      PATH: '',
      CODEX_HOME: '',
      COPILOT_HOME: '',
      GH_TOKEN: '',
      GITHUB_TOKEN: '',
    }),
  })

  expect(result.exitCode).toBe(0)
  expect(readdirSync(decoy)).toEqual([])
}

// An invalid personal lock file prints a sync command that repeats --home in
// sync and doctor, and pasting it after removing the file rebuilds that lock.
test.skipIf(process.platform === 'win32')(
  'invalid personal lock file steps repeat the home and rebuild it when pasted',
  () => {
    const { cwd, home, scope } = profile('my home')
    const lock = join(home, '.atlas/atlas.lock.json')
    writeFileSync(lock, '{')

    const expected = `atlas sync --scope user --home ${shellArgument(home)}`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)

    expect(sync.stderr).toContain(
      `remove it and run ${expected} to resolve the pins again.`,
    )

    const doctor = run(cwd, 'doctor', ...scope)
    expect(doctor.code).toBe(1)

    expect(doctor.stdout).toContain(
      `remove it and run ${expected} to resolve the pins again.`,
    )

    const step = /remove it and run (atlas sync [^\n]*?) to resolve/.exec(
      sync.stderr,
    )?.[1]

    expect(step).toBe(expected)

    rmSync(lock)
    paste(cwd, step!)
    expect(JSON.parse(readFileSync(lock, 'utf8')).schema).toBe(1)
    expect(run(cwd, 'doctor', ...scope).code).toBe(0)
  },
)

// Offline sync and doctor for an uncached personal GitHub pack print a sync
// command that repeats --home, and pasting it populates that home's cache.
test.skipIf(process.platform === 'win32')(
  'offline uncached GitHub pack steps repeat the home and populate it when pasted',
  () => {
    const { cwd, home, scope } = profile('my home')
    const ref = 'a'.repeat(40)
    const markdown = '## Remote\nUse the shared process.'
    const sha256 = guidanceDigest(markdown)

    const descriptor = JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      description: 'Remote review rules.',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    })

    const manifest = join(home, '.atlas/atlas.json')

    writeFileSync(
      manifest,
      JSON.stringify({
        schema: 2,
        sources: { team: { repo: 'example/handbook', ref } },
        packs: { 'team/review': { version: '1.0.0', sha256 } },
      }),
    )

    const expected = `atlas sync --scope user --home ${shellArgument(home)}`
    const offline = run(cwd, 'sync', '--offline', ...scope)
    expect(offline.code).toBe(1)

    expect(offline.stderr).toContain(
      `No verified cached copy of "team/review". Run ${expected} online first.`,
    )

    const doctor = run(cwd, 'doctor', ...scope)
    expect(doctor.code).toBe(1)

    expect(doctor.stdout).toContain(
      `No verified cached copy of "team/review". Run ${expected} online first.`,
    )

    const step = /Run (atlas sync [^\n]*?) online first\./.exec(
      offline.stderr,
    )?.[1]

    expect(step).toBe(expected)

    const entry = (path: string, text: string) => {
      const bytes = Buffer.from(text, 'utf8')

      return {
        type: 'file',
        path,
        size: bytes.length,
        encoding: 'base64',
        content: bytes.toString('base64'),
        sha: createHash('sha1')
          .update(`blob ${bytes.length}\0`)
          .update(bytes)
          .digest('hex'),
      }
    }

    const routes: Record<string, unknown> = {
      [`https://api.github.com/repos/example/handbook/contents/review/1.0.0.json?ref=${ref}`]:
        entry('review/1.0.0.json', descriptor),
      [`https://api.github.com/repos/example/handbook/contents/review/rules.md?ref=${ref}`]:
        entry('review/rules.md', markdown),
    }

    const preload = join(cwd, 'github-preload.ts')

    writeFileSync(
      preload,
      `
      const routes = ${JSON.stringify(routes)}
      globalThis.fetch = async (input) => {
        const body = routes[String(input)]
        if (body === undefined) return new Response('{}', { status: 404 })
        return new Response(JSON.stringify(body), { status: 200 })
      }
      `,
    )

    paste(cwd, step!, preload)
    expect(existsSync(join(home, '.atlas/cache'))).toBe(true)
    expect(run(cwd, 'sync', '--offline', ...scope).code).toBe(0)
  },
)

// When no one-line word can name the home, invalid lockfile and offline
// uncached pack errors name the options in words.
test.skipIf(process.platform === 'win32')(
  'lockfile and uncached pack errors name the options in words for a line-break home',
  () => {
    const { cwd, home, scope } = profile('home\n')
    const lock = join(home, '.atlas/atlas.lock.json')
    writeFileSync(lock, '{')

    expect(run(cwd, 'sync', ...scope).stderr).toContain(
      'remove it and run atlas sync with the same scope and home options to resolve the pins again.',
    )

    rmSync(lock)

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({
        schema: 2,
        sources: { team: { repo: 'example/handbook', ref: 'a'.repeat(40) } },
        packs: {
          'team/review': {
            version: '1.0.0',
            sha256: guidanceDigest('## Remote\nUse the shared process.'),
          },
        },
      }),
    )

    expect(run(cwd, 'sync', '--offline', ...scope).stderr).toContain(
      'Run atlas sync with the same scope and home options online first.',
    )
  },
)
