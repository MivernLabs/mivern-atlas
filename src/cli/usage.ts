import { version } from '../../package.json'
import {
  createStyle,
  terminalSymbols,
  writeStdoutLine,
  type Style,
} from '../terminal/index.ts'
import { AtlasError, type ErrorDetails } from '../errors/index.ts'
import { mark } from '../output/index.ts'
import {
  commands,
  commonOptions,
  commandProfileOptions,
  profileOptions,
  type Command,
  type CommandForm,
} from './command-table.ts'
import { tagline } from './banner.ts'
import { writeError } from './error-output.ts'

function optionRows(
  entries: readonly (readonly [label: string, description: string])[],
  style: Style,
): string {
  const width = Math.max(...entries.map(([label]) => Bun.stringWidth(label)))

  return entries
    .map(([label, description]) => {
      const gap = ' '.repeat(width - Bun.stringWidth(label) + 2)

      return `  ${style.accent(label)}${gap}${description}`
    })
    .join('\n')
}

function commandHelp(
  command: Command,
  actionForm: CommandForm | undefined,
  style: Style,
): string {
  const forms: readonly CommandForm[] = actionForm
    ? [actionForm]
    : command.forms

  const action = actionForm?.action

  const parts = [
    forms
      .map(
        (form, index) =>
          `${index === 0 ? style.bold('Usage') : '     '}  ${style.accent(`atlas ${form.label} [options]${'trailing' in form ? ` ${form.trailing}` : ''}`)}`,
      )
      .join('\n'),
    (actionForm?.description ?? command.description) + '.',
  ]

  if ('notes' in command) {
    for (const note of command.notes) {
      const text =
        typeof note === 'string'
          ? note
          : note
              .filter(
                (part) =>
                  !action ||
                  !('actions' in part) ||
                  part.actions.some((name) => name === action),
              )
              .map((part) => part.text)
              .join(' ')

      if (text) parts.push(text)
    }
  }

  for (const form of forms) {
    if (!form.options) continue

    const heading =
      !actionForm && forms.length > 1 && form.label !== command.name
        ? `Options for ${form.label}`
        : 'Options'

    parts.push(`${style.bold(heading)}\n${optionRows(form.options, style)}`)
  }

  const globals = [...commandProfileOptions(command), ...commonOptions]

  parts.push(`${style.bold('Global options')}\n${optionRows(globals, style)}`)

  const examples = command.examples.filter(
    (example) => !action || example.split(' ')[2] === action,
  )

  if (examples.length)
    parts.push(
      `${style.bold('Examples')}\n${examples.map((example) => `  ${style.accent(example)}`).join('\n')}`,
    )

  return parts.join('\n\n')
}

export function printHelp(command?: Command, actionForm?: CommandForm): void {
  const style = createStyle(process.stdout)
  const separator = style.hint(terminalSymbols().info)
  const header = `${style.bold(`Mivern Atlas ${version}`)} ${separator} ${tagline}`

  if (command) {
    writeStdoutLine(`${header}\n\n${commandHelp(command, actionForm, style)}`)

    return
  }

  const rows = commands.flatMap((command) =>
    command.forms.map(
      (form) =>
        [
          form.label,
          'description' in form ? form.description : command.description,
        ] as const,
    ),
  )

  writeStdoutLine(
    [
      header,
      `${style.bold('Usage')}  ${style.accent('atlas <command> [options]')}`,
      `${style.bold('Commands')}\n${optionRows(rows, style)}`,
      `${style.bold('Global options')}\n${optionRows([...profileOptions, ...commonOptions], style)}`,
      `Run ${style.accent('atlas <command> --help')} for its options and examples.`,
    ].join('\n\n'),
  )
}

export function usageError(
  what: string,
  command?: Command,
  details: ErrorDetails = {},
): undefined {
  const help = mark(
    'command',
    `atlas${command ? ` ${command.name}` : ''} --help`,
  )

  const next = command
    ? ['Run ', help, ' for its options.']
    : ['Run ', help, ' to list commands.']

  writeError(new AtlasError('usage', what, { next: [next], ...details }))
  process.exitCode = 2
}
