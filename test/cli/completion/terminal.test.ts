import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { shellSetup } from '../../../src/cli/completion/shells.ts'
import { childEnvironment, cliSupport } from '../../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

const bootstrap = {
  bash: `bind -x '"\\C-x\\C-p":atlas_buffer'
atlas_buffer() { printf '\\nBUFFER<%s>\\n' "$READLINE_LINE"; READLINE_LINE=""; READLINE_POINT=0; }
PS1='ATLAS> '
`,
  zsh: `atlas_buffer() { printf '\\nBUFFER<%s>\\n' "$BUFFER"; BUFFER=""; CURSOR=0; }
zle -N atlas_buffer
bindkey '^X^P' atlas_buffer
PROMPT='ATLAS> '
`,
}

function project(cwd: string) {
  mkdirSync(join(cwd, 'empty'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      schema: 2,
      packs: {},
      scopes: {
        'apps/mobile client': { packs: { rails: '1.1.0' } },
        'apps/colon:test': { packs: {} },
        'apps/build=fast': { packs: {} },
      },
      sources: { empty: './empty' },
    }),
  )
}

const cases = [
  [
    'atlas rules --path apps/mob',
    /^atlas rules --path apps\/mobile\\ client ?$/,
  ],
  [
    'atlas rules --path apps/colon:t',
    /^atlas rules --path apps\/colon:test ?$/,
  ],
  [
    'atlas scope remove apps/build=f',
    /^atlas scope remove apps\/build=fast ?$/,
  ],
  ['atlas scope remove apps/build=', /^atlas scope remove apps\/build=fast ?$/],
  [
    'atlas rules --path=apps/build=f',
    /^atlas rules --path=apps\/build=fast ?$/,
  ],
  ['atlas rules --path=apps/build=', /^atlas rules --path=apps\/build=fast ?$/],
  [
    'atlas update --path "apps/mobile client" ra',
    /^atlas update --path "apps\/mobile client" rails ?$/,
  ],
  [
    String.raw`atlas rules --path 'apps\mob`,
    /^atlas rules --path 'apps\/mobile client'? ?$/,
  ],
  [
    'atlas rules --path "apps/mob',
    /^atlas rules --path "apps\/mobile client"? ?$/,
  ],
  [
    "atlas rules --path 'apps/mob",
    /^atlas rules --path 'apps\/mobile client'? ?$/,
  ],
  ['atlas add em', /^atlas add empty\/$/],
] as const

for (const shell of ['bash', 'zsh'] as const) {
  const executable = Bun.which(shell)

  const version =
    shell === 'bash' && executable && process.platform !== 'win32'
      ? Bun.spawnSync([executable, '--version'], { env: childEnvironment({}) })
          .stdout.toString()
          .match(/version (\d+\.\d+\.\d+)/)?.[1]
      : undefined

  const legacy = version?.startsWith('3.') ?? false
  const label = version ? `bash ${version}` : shell

  test.skipIf(process.platform === 'win32' || !executable)(
    `inserts scope paths and source prefixes on Tab in ${label}`,
    async () => {
      if (!executable) throw new Error(`Missing ${shell}`)

      const cwd = fixture()
      project(cwd)
      const rc = join(cwd, shell === 'zsh' ? '.zshrc' : 'bashrc')
      const examples = legacy ? cases.slice(0, 7) : cases

      const setup = legacy
        ? "PS1='ATLAS> '\nHISTCONTROL=\nHISTFILE=/dev/null\nHISTTIMEFORMAT=\nset -o history"
        : bootstrap[shell]

      writeFileSync(
        rc,
        `atlas() {
    case "$1" in
        completion|__complete) "$ATLAS_BUN" "$ATLAS_CLI" "$@" ;;
        *) printf 'BUFFER<%s>\\n' "$(history 1 | sed -E 's/^ *[0-9]+[[:space:]]+//')" ;;
    esac
}
${shellSetup[shell]}
${setup}`,
      )

      const command =
        shell === 'bash'
          ? [executable, '--noprofile', '--rcfile', rc, '-i']
          : [executable, '-i']

      const closed = Promise.withResolvers<void>()
      let trace = ''
      let sent = 0

      const child = Bun.spawn(command, {
        cwd,
        env: childEnvironment({
          HOME: cwd,
          USERPROFILE: cwd,
          ZDOTDIR: cwd,
          ATLAS_BUN: process.execPath,
          ATLAS_CLI: cli,
          TERM: 'xterm-256color',
        }),
        timeout: 6500,
        killSignal: 'SIGKILL',
        terminal: {
          cols: 120,
          rows: 30,
          data(terminal, data) {
            trace += Buffer.from(data).toString()
            const screen = Bun.stripANSI(trace)
            const buffers = [...screen.matchAll(/BUFFER<([^\r\n]*)>/g)]

            if (sent === 0 && !screen.includes('ATLAS> ')) return
            if (buffers.length !== sent) return

            const next = examples[sent++]

            terminal.write(
              next ? next[0] + (legacy ? '\t\n' : '\t\x18\x10') : 'exit\n',
            )
          },
          exit() {
            closed.resolve()
          },
        },
      })

      try {
        const [code] = await Promise.all([child.exited, closed.promise])

        const inserted = [
          ...Bun.stripANSI(trace).matchAll(/BUFFER<([^\r\n]*)>/g),
        ].map((match) => match[1])

        if (code !== 0)
          throw new Error(`Shell exited with ${code}.
${Bun.stripANSI(trace)}`)

        expect(inserted).toHaveLength(examples.length)

        for (const [index, [input, expected]] of examples.entries()) {
          expect({ input, inserted: inserted[index] }).toEqual({
            input,
            inserted: expect.stringMatching(expected),
          })
        }
      } finally {
        child.terminal?.close()
      }
    },
    8000,
  )
}
