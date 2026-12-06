import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { shellSetup } from '../../../src/cli/completion/shells.ts'
import { cliSupport, childEnvironment } from '../../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({ HOME: cwd, USERPROFILE: cwd, NO_COLOR: '1' }),
  })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

test('completes commands, subcommands, options and shell names', () => {
  const cwd = fixture()

  for (const [args, values] of [
    [['ru'], ['rules']],
    [['imp'], ['import']],
    [['import', '--ap'], ['--apply']],
    [['pack', ''], ['validate']],
    [['pack', 'validate', '--j'], ['--json']],
    [['mc'], ['mcp']],
    [
      ['mcp', ''],
      ['add', 'remove', 'list', 'serve'],
    ],
    [['mcp', 'add', '--en'], ['--env']],
    [['mcp', 'list', '--j'], ['--json']],
    [['mcp', 'serve', '--ho'], ['--home']],
    [['mcp', 'serve', '--sc'], []],
    [
      ['scope', ''],
      ['list', 'remove'],
    ],
    [['scope', 'list', '--j'], ['--json']],
    [['scope', 'remove', '--j'], []],
    [
      ['skill', 'add', '--ho'],
      ['--home', '--host'],
    ],
    [['skill', 'remove', '--na'], []],
    [['source', 'add', '--r'], ['--ref']],
    [['source', 'list', '--j'], ['--json']],
    [['source', 'update', '--d'], ['--dry-run']],
    [['skill', 'update', '--r'], ['--ref']],
    [['update', '-i'], ['-i']],
    [['rules', '-i'], ['-i']],
    [['rules', 'disable', '-i'], []],
    [['--no-input', 'up'], ['update']],
    [
      ['completion', ''],
      ['bash', 'zsh', 'fish', 'powershell'],
    ],
  ] as const) {
    const result = run(cwd, '__complete', '--', ...args)

    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout.trimEnd().split('\n').at(-1)).toBe(':4')

    expect(
      result.stdout
        .split('\n')
        .slice(0, -2)
        .map((line) => line.split('\t')[0]),
    ).toEqual([...values])
  }
})

test('keeps the callback out of help and unknown command suggestions', () => {
  const cwd = fixture()
  const list = run(cwd, '--help').stdout
  const help = run(cwd, 'completion', '--help').stdout
  const typo = run(cwd, 'complet')

  expect(list).not.toContain('__complete')
  expect(help).not.toContain('__complete')

  for (const args of [[], ['zsh'], ['--help']]) {
    const former = run(cwd, 'complete', ...args)

    expect(former.code).toBe(2)
    expect(former.stderr).toContain('Did you mean completion?')
  }

  expect(run(cwd, '__complete', '--', 'unknown-command', '--h')).toEqual({
    code: 0,
    stdout: '',
    stderr: '',
  })

  for (const args of [
    ['unknown-command'],
    ['skill', 'unknown-subcommand', '--h'],
  ]) {
    expect(run(cwd, '__complete', '--', ...args)).toEqual({
      code: 0,
      stdout: '',
      stderr: '',
    })
  }

  expect(typo.code).toBe(2)
  expect(typo.stderr).not.toContain('__complete')

  expect(run(cwd, '__complete', '--help')).toEqual({
    code: 0,
    stdout: '',
    stderr: '',
  })

  expect(run(cwd, 'completion', 'tcsh')).toMatchObject({
    code: 2,
    stdout: '',
    stderr: expect.stringContaining('Unknown shell "tcsh".'),
  })

  expect(run(cwd, 'completion').code).toBe(2)
})

test('shows the tested setup lines in help, the reference and the guide', () => {
  const help = run(fixture(), 'completion', '--help').stdout

  const reference = readFileSync(
    new URL('../../../docs/reference/cli/completion.md', import.meta.url),
    'utf8',
  ).replaceAll('\\|', '|')

  const guide = readFileSync(
    new URL('../../../docs/guides/shell-completion.md', import.meta.url),
    'utf8',
  )

  expect(guide).toContain(
    'if (!(Test-Path -Path $PROFILE)) { New-Item -Path $PROFILE -ItemType File -Force }',
  )

  expect(guide).toContain('Windows client editions')
  expect(guide).toContain('Windows Server defaults to RemoteSigned.')

  for (const setup of Object.values(shellSetup)) {
    expect(help).toContain(setup)
    expect(reference).toContain(setup)
    expect(guide).toContain(setup)
  }
})

const smoke = [
  {
    shell: 'bash',
    executable: 'bash',
    args: ['--noprofile', '--norc', '-c'],
    load: `atlas() { "$ATLAS_BUN" "$ATLAS_CLI" "$@"; }; ${shellSetup.bash} && COMP_WORDS=(atlas skil) && COMP_CWORD=1 && COMP_LINE="atlas skil" && COMP_POINT=10 && __atlas_complete && printf "%s\\n" "\${COMPREPLY[@]}" && COMP_WORDS=(atlas update --path '"apps/mobile client"' ra) && COMP_CWORD=4 && COMP_LINE='atlas update --path "apps/mobile client" ra' && COMP_POINT=\${#COMP_LINE} && __atlas_complete && printf "%s\\n" "\${COMPREPLY[@]}" && COMP_WORDS=(atlas add core@1.2) && COMP_CWORD=2 && COMP_LINE='atlas add core@1.2' && COMP_POINT=\${#COMP_LINE} && __atlas_complete atlas @1.2 add && printf "%s\\n" "\${COMPREPLY[@]}"`,
    expected: ['skill', 'rails', '@1.2.0'],
  },
  {
    shell: 'zsh',
    executable: 'zsh',
    args: ['-f', '-c'],
    load: `atlas() { "$ATLAS_BUN" "$ATLAS_CLI" "$@"; }; ${shellSetup.zsh} && print -r -- "$_comps[atlas]"`,
    expected: ['_atlas'],
  },
  {
    shell: 'fish',
    executable: 'fish',
    args: ['--no-config', '-c'],
    load: `function atlas; "$ATLAS_BUN" "$ATLAS_CLI" $argv; end; ${shellSetup.fish}; complete -C "atlas skil"`,
    expected: ['skill\tManage selected skills and their host copies'],
  },
  {
    shell: 'powershell',
    executable: 'pwsh',
    args: ['-NoLogo', '-NoProfile', '-Command'],
    load: `function atlas { & $env:ATLAS_BUN $env:ATLAS_CLI @args }; ${shellSetup.powershell}; [System.Management.Automation.CommandCompletion]::CompleteInput("atlas skil", 10, $null).CompletionMatches.ListItemText; $line = 'atlas update --path "apps/mobile client" ra'; [System.Management.Automation.CommandCompletion]::CompleteInput($line, $line.Length, $null).CompletionMatches.ListItemText`,
    expected: ['skill', 'rails'],
  },
] as const

for (const { shell, executable, args, load, expected } of smoke) {
  const binary = Bun.which(executable)

  test(`generates the ${shell} completion script`, () => {
    const result = run(fixture(), 'completion', shell)

    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('__complete')

    if (shell === 'zsh') {
      expect(result.stdout).toContain('if _describe ')
      expect(result.stdout).not.toContain('eval _describe')
    }

    const header = result.stdout.split('\n')

    if (shell === 'zsh') expect(header.shift()).toBe('#compdef atlas')

    expect(header[0]).toBe(
      '# Adapted from Cobra shell completion templates (Apache-2.0).',
    )

    expect(header[3]).toContain('THIRD-PARTY-NOTICES.txt')
  })

  test.skipIf(!binary || (process.platform === 'win32' && shell === 'bash'))(
    `loads ${shell} completion in ${executable}`,
    () => {
      if (!binary) throw new Error(`Missing ${executable}`)

      const cwd = fixture()

      writeFileSync(
        join(cwd, 'atlas.json'),
        JSON.stringify({
          schema: 2,
          packs: {},
          scopes: { 'apps/mobile client': { packs: { rails: '1.1.0' } } },
        }),
      )

      const result = Bun.spawnSync([binary, ...args, load], {
        cwd,
        env: childEnvironment({
          HOME: cwd,
          USERPROFILE: cwd,
          ZDOTDIR: cwd,
          XDG_CONFIG_HOME: cwd,
          ATLAS_BUN: process.execPath,
          ATLAS_CLI: cli,
        }),
      })

      expect(result.stderr.toString()).toBe('')
      expect(result.exitCode).toBe(0)

      expect(result.stdout.toString().trim().split(/\r?\n/)).toEqual([
        ...expected,
      ])
    },
  )
}

const zsh = Bun.which('zsh')

test.skipIf(!zsh)('registers the Zsh script when autoloaded from fpath', () => {
  if (!zsh) throw new Error('Missing zsh')

  const cwd = fixture()
  writeFileSync(join(cwd, '_atlas'), run(cwd, 'completion', 'zsh').stdout)

  const result = Bun.spawnSync(
    [
      zsh,
      '-fc',
      'fpath=("$HOME" $fpath); autoload -Uz compinit; compinit -D; print -r -- "$_comps[atlas]"',
    ],
    { cwd, env: childEnvironment({ HOME: cwd, ZDOTDIR: cwd }) },
  )

  expect(result.exitCode).toBe(0)
  expect(result.stderr.toString()).toBe('')
  expect(result.stdout.toString().trim()).toBe('_atlas')
})

test('completes source aliases in each scope and offers each selected skill once', () => {
  const cwd = fixture()
  const home = fixture()
  const profile = ['--scope', 'user', '--home', home]

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'init', ...profile).code).toBe(0)
  expect(run(cwd, 'source', 'add', 'project-team', './catalog').code).toBe(0)

  expect(
    run(cwd, 'source', 'add', 'personal-team', './catalog', ...profile).code,
  ).toBe(0)

  writeFileSync(
    join(cwd, 'atlas.skills.json'),
    JSON.stringify({
      schema: 1,
      skills: {
        'review-first': { request: './one', hosts: ['codex'] },
        'review-second': { request: './two', hosts: ['codex'] },
      },
    }),
  )

  const candidates = (...words: string[]) => {
    const result = run(cwd, '__complete', '--', ...words)
    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')

    return result.stdout
      .trimEnd()
      .split('\n')
      .slice(0, -1)
      .map((line) => line.split('\t')[0])
  }

  for (const action of ['update', 'remove']) {
    expect(candidates('source', action, 'pro')).toEqual(['project-team'])

    expect(candidates('source', action, ...profile, 'per')).toEqual([
      'personal-team',
    ])
  }

  expect(candidates('skill', 'update', 'review-')).toEqual([
    'review-first',
    'review-second',
  ])

  expect(candidates('skill', 'update', 'review-first', 'review-')).toEqual([
    'review-second',
  ])
})
