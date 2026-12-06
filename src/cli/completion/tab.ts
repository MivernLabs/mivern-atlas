import { parseArgs } from 'node:util'
import {
  Option,
  RootCommand,
  ShellCompDirective,
  script,
  type Complete,
} from '@bomb.sh/tab'
import {
  commands,
  commandProfileOptions,
  commonOptions,
} from '../command-table.ts'
import { parseOptions } from '../options.ts'
import {
  completionPathPrefix,
  valueCandidates,
  type ValueCandidates,
} from './values.ts'
import { shellSetup, type Shell } from './shells.ts'

import { bashScript } from './scripts/bash.ts'
import { zshScript } from './scripts/zsh.ts'
import { powershellScript } from './scripts/powershell.ts'
import { completionCallback, replaceTemplate } from './scripts/template.ts'

export { completionCallback }

function captureTabOutput(run: () => void): string {
  const lines: string[] = []
  const log = console.log

  console.log = (line: string) => lines.push(line)

  try {
    run()
  } finally {
    console.log = log
  }

  return lines.length === 0 ? '' : lines.join('\n') + '\n'
}

export function completionScript(shell: Shell): string {
  const generated = captureTabOutput(() => script(shell, 'atlas', 'atlas'))

  const adapt = {
    bash: bashScript,
    zsh: zshScript,
    powershell: powershellScript,
    fish: (template: string) =>
      replaceTemplate(
        template,
        'atlas complete --',
        `atlas ${completionCallback} --`,
        2,
      ),
  }

  const notice = `# Adapted from Cobra shell completion templates (Apache-2.0).
# Copyright 2013-2023 The Cobra Authors
# Atlas modifies the templates distributed by @bomb.sh/tab.
# See THIRD-PARTY-NOTICES.txt for license notices.
`

  const adapted = adapt[shell](generated)

  return shell === 'zsh'
    ? replaceTemplate(adapted, '#compdef atlas\n', '#compdef atlas\n' + notice)
    : notice + adapted
}

export async function complete(args: string[]): Promise<void> {
  const current = args.pop() ?? ''

  const { positionals } = parseArgs({
    args,
    options: parseOptions,
    allowPositionals: true,
    strict: false,
  })

  const [name, subcommand] = positionals

  const command = commands.find((item) => item.name === name)

  if (name !== undefined && !command) return

  if (command && subcommand !== undefined) {
    const literals = command.forms
      .map(({ label }) => label.split(' ')[1])
      .filter((word) => word && /^[a-z-]+$/.test(word))

    if (literals.length && !literals.includes(subcommand)) return
  }

  const candidates = await valueCandidates(args, current)
  const root = new RootCommand()
  root.optionLookupMode = 'parent-first'

  for (const [label, description] of commonOptions) {
    addOption(root, label, description, candidates)
  }

  for (const command of commands) {
    const parent = root.command(command.name, command.description)

    for (const [label, description] of commandProfileOptions(command)) {
      addOption(parent, label, description, candidates)
    }

    for (const form of command.forms) {
      const subcommand = form.label.split(' ')[1]

      const child =
        subcommand && /^[a-z-]+$/.test(subcommand)
          ? root.command(
              `${command.name} ${subcommand}`,
              'description' in form ? form.description : command.description,
            )
          : parent

      if ('options' in form) {
        for (const [label, description] of form.options) {
          if (
            command.name === 'rules' &&
            positionals[1] !== undefined &&
            label === '-i, --interactive'
          )
            continue

          addOption(child, label, description, candidates)
        }
      }

      const positional = child.value === 'scope remove' ? 'paths' : child.value
      const variadic = form.label.endsWith('...]')

      if (
        positional === 'add' ||
        positional === 'remove' ||
        positional === 'update' ||
        positional === 'skill add' ||
        positional === 'paths'
      ) {
        child.argument('value', offerValues(candidates, positional), variadic)
      }

      if (positional === 'source update' || positional === 'source remove')
        child.argument('alias', offerValues(candidates, 'source alias'))

      if (positional === 'skill update')
        child.argument('name', offerValues(candidates, 'skill update'), true)

      if (positional === 'rules disable' || positional === 'rules enable') {
        child.argument('pack', offerValues(candidates, 'rule'))
        child.argument('heading', offerValues(candidates, 'rule'))
      }

      if (positional === 'rules approve' || positional === 'rules decline')
        child.argument('id', offerValues(candidates, 'proposal'))

      if (command.name === 'completion') {
        child.argument('shell', (offer) => {
          for (const shell of Object.keys(shellSetup)) offer(shell, '')
        })
      }
    }
  }

  // Tab scans options and their values as separate words before the cursor.
  const words = args.flatMap((word) =>
    word.startsWith('--') && word.includes('=')
      ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)]
      : [word],
  )

  const prefix =
    current.startsWith('--path=') ||
    args.at(-1) === '--path' ||
    (name === 'scope' && subcommand === 'remove')
      ? completionPathPrefix(current)
      : current

  // Pass the first "=" as an option separator. Tab otherwise splits a
  // path containing "=" again when it filters the response.
  const separator = prefix.startsWith('--') ? prefix.indexOf('=') : -1
  const valuePrefix = separator === -1 ? prefix : prefix.slice(separator + 1)

  if (separator !== -1) words.push(prefix.slice(0, separator))

  const literalEquals =
    valuePrefix.includes('=') && !valuePrefix.startsWith('-')

  const result = captureTabOutput(() =>
    root.parse([...words, literalEquals ? '' : valuePrefix]),
  )

  const lines = result.trimEnd().split('\n')

  if (!name && prefix && !prefix.startsWith('-') && lines.length === 1) return

  if (literalEquals) {
    const directive = lines.pop()
    const matches = lines.filter((line) => line.startsWith(valuePrefix))

    process.stdout.write([...matches, directive].join('\n') + '\n')

    return
  }

  if (lines.length === 2 && lines[0]?.split('\t')[0]?.endsWith('/')) {
    const { ShellCompDirectiveNoFileComp, ShellCompDirectiveNoSpace } =
      ShellCompDirective

    process.stdout.write(
      `${lines[0]}\n:${ShellCompDirectiveNoFileComp | ShellCompDirectiveNoSpace}\n`,
    )

    return
  }

  process.stdout.write(result)
}

function offerValues(
  candidates: ValueCandidates,
  kind: Parameters<ValueCandidates>[0],
): (offer: Complete) => void {
  return (offer) => {
    for (const { value, description } of candidates(kind)) {
      offer(value, [...(description ?? '')].slice(0, 120).join(''))
    }
  }
}

function addOption(
  command: Option['command'],
  label: string,
  description: string,
  candidates: ValueCandidates,
): void {
  const flags = label.split(' <', 1)[0]!
  const [short, long = short] = flags.split(', ')
  const name = long!.slice(2)
  const alias = short === long ? undefined : short?.slice(1)
  const option = parseOptions[name as keyof typeof parseOptions]
  const kind = name === 'path' && label.endsWith('<scope>') ? 'paths' : name

  const handler =
    kind === 'host' || kind === 'scope' || kind === 'paths'
      ? offerValues(candidates, kind)
      : undefined

  command.options.set(
    name,
    new Option(
      command,
      name,
      description,
      handler,
      alias,
      option.type === 'boolean',
    ),
  )
}
