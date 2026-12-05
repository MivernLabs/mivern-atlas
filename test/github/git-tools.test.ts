import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { expect, test } from 'bun:test'
import { runTool, toolEnvironment } from '../../src/git/index.ts'
import {
  resolveGithubCommit,
  withGithubSession,
} from '../../src/github/index.ts'
import { ghToken } from '../../src/github/credentials.ts'
import { GithubGit } from '../../src/github/git-transport.ts'
import { parseSource } from '../../src/github/source.ts'
import { githubSupport } from '../support/index.ts'
import { gitFixtures, catalog, fixtureGit } from './git-fixture.ts'

const { github } = githubSupport
const fixtures = gitFixtures()
const { createRepository, remote } = fixtures

async function toolFixture(
  name: 'git' | 'gh',
  script: string,
  directory = fixtures.bin,
): Promise<void> {
  if (process.platform !== 'win32') {
    const file = join(directory, name)

    if (existsSync(file)) chmodSync(file, 0o755)

    writeFileSync(file, '#!/bin/sh\n' + script, { mode: 0o755 })

    return
  }

  const entrypoint = join(fixtures.fixture, 'tool.ts')
  const output = join(fixtures.fixture, 'tool.exe')

  writeFileSync(
    entrypoint,
    `
    import { writeFileSync } from 'node:fs'
    const mode = process.env.ATLAS_TOOL_MODE
    const marker = process.env.ATLAS_TOOL_MARKER!
    if (Bun.argv.includes('grandchild')) {
      await Bun.sleep(2500)
      writeFileSync(marker + '.leaked', 'alive')
    } else if (mode === 'gh') {
      if (Bun.argv.slice(-4).join(' ') !== 'auth token --hostname github.com' || process.env.GH_PROMPT_DISABLED !== '1') process.exit(1)
      writeFileSync(marker, 'started')
      console.log('fixture-gh-token')
    } else {
      Bun.spawn([process.execPath, 'grandchild'], { stdout: 'ignore', stderr: 'ignore', stdin: 'ignore' })
      writeFileSync(marker, 'started')
      await Bun.sleep(15000)
    }
  `,
  )

  const result = await Bun.build({
    entrypoints: [entrypoint],
    compile: { outfile: output },
  })

  expect(result.success).toBe(true)
  copyFileSync(output, join(directory, name + '.exe'))
}

test('uses a per-user gh install from home and preserves token precedence', async () => {
  const marker = join(fixtures.fixture, 'gh-invoked')

  await toolFixture(
    'gh',
    [
      '[ "$*" = "auth token --hostname github.com" ] || exit 1',
      '[ "$GH_PROMPT_DISABLED" = "1" ] || exit 1',
      'if read -r input; then exit 1; fi',
      'printf "started" > "$ATLAS_TOOL_MARKER"',
      'printf "%s\n" "fixture-gh-token"',
    ].join('\n'),
  )

  process.env.ATLAS_TOOL_MARKER = marker
  process.env.ATLAS_TOOL_MODE = 'gh'
  process.env.GH_HOST = 'enterprise.example.test'
  const { fetcher, calls } = github({})

  const run = () =>
    withGithubSession(() => resolveGithubCommit(catalog, fetcher), {
      useLocalTools: true,
      remote: () => {
        throw new Error('Unexpected Git fallback')
      },
    })

  const original = process.cwd()

  try {
    process.chdir(fixtures.fixture)
    process.env.GITHUB_TOKEN = 'from-environment'
    await expect(run()).rejects.toThrow('token in GITHUB_TOKEN')
    expect(existsSync(marker)).toBe(false)
    delete process.env.GITHUB_TOKEN

    const projectTool = await runTool({
      name: 'gh',
      cwd: fixtures.fixture,
      projectRoot: fixtures.fixture,
      args: ['auth', 'token', '--hostname', 'github.com'],
      env: process.env,
      signal: AbortSignal.timeout(1000),
      maxBuffer: 1024,
    })

    expect(projectTool).toEqual({ kind: 'missing' })
    expect(existsSync(marker)).toBe(false)

    await expect(run()).rejects.toThrow(
      'token from the gh login for github.com',
    )

    expect(existsSync(marker)).toBe(true)

    expect(calls.at(-1)?.headers.get('Authorization')).toBe(
      'Bearer fixture-gh-token',
    )
  } finally {
    process.chdir(original)
  }
}, 20_000)

test('ignores a gh executable in the current folder when PATH contains dot', async () => {
  const marker = join(fixtures.fixture, 'gh-invoked')

  await toolFixture(
    'gh',
    [
      'printf "started" > "$ATLAS_TOOL_MARKER"',
      'printf "%s\n" "fixture-gh-token"',
    ].join('\n'),
    fixtures.repository,
  )

  process.env.ATLAS_TOOL_MARKER = marker
  process.env.ATLAS_TOOL_MODE = 'gh'
  process.env.PATH = '.'
  const original = process.cwd()

  try {
    process.chdir(fixtures.repository)
    expect(await ghToken()).toBeUndefined()
    expect(existsSync(marker)).toBe(false)
    expect(readdirSync(fixtures.temp)).toEqual([])
  } finally {
    process.chdir(original)
  }
}, 20_000)

test('stops a Git child and grandchild and removes the temporary bare snapshot', async () => {
  const sha = createRepository()
  const marker = join(fixtures.fixture, 'child-started')

  await toolFixture(
    'git',
    [
      '( /bin/sleep 2.5; /usr/bin/touch "$ATLAS_TOOL_MARKER.leaked" ) &',
      '/usr/bin/touch "$ATLAS_TOOL_MARKER"',
      'wait',
    ].join('\n'),
  )

  process.env.ATLAS_TOOL_MARKER = marker

  const gitClient = new GithubGit({
    remote,
    async command(options) {
      if (options.args.includes('--get-url'))
        return { kind: 'ok', stdout: Buffer.from(remote()) }

      if (!options.args.includes('fetch')) {
        // Initialize a bare repository with the real Git before the timeout.
        execFileSync(fixtureGit ?? 'git', options.args, {
          cwd: options.cwd,
          stdio: 'ignore',
        })

        return { kind: 'ok', stdout: Buffer.alloc(0) }
      }

      const pack = join(options.cwd, 'objects', 'pack')

      for (const name of ['fixture.pack', 'fixture.idx']) {
        const file = join(pack, name)

        if (!existsSync(file)) {
          writeFileSync(file, 'fixture')
          chmodSync(file, 0o444)
        }
      }

      return runTool({
        name: 'git',
        cwd: options.cwd,
        args: options.args,
        env: { ...process.env, PATH: fixtures.bin },
        signal: AbortSignal.timeout(1250),
        maxBuffer: 1024,
      })
    },
  })

  try {
    await expect(gitClient.snapshot(parseSource(catalog), sha)).rejects.toThrow(
      'Git over SSH timed out',
    )

    expect(existsSync(marker)).toBe(true)
  } finally {
    await gitClient.close()
  }

  expect(readdirSync(fixtures.temp)).toEqual([])
  await setTimeout(2700)
  expect(existsSync(marker + '.leaked')).toBe(false)
}, 20_000)

test.skipIf(process.platform !== 'win32')(
  'normalizes Windows tool environment names',
  () => {
    expect(
      toolEnvironment({
        Path: fixtures.bin,
        git_dir: fixtures.fixture,
        git_ssh_command: 'ssh.exe',
        gh_token: 'test',
      }),
    ).toEqual({
      PATH: fixtures.bin,
      GIT_DIR: fixtures.fixture,
      GIT_SSH_COMMAND: 'ssh.exe',
      GH_TOKEN: 'test',
    })
  },
)
