import { suggest } from '../errors/index.ts'
import { type ParsedArguments } from './arguments.ts'
import { commands, profileOptions, type Command } from './command-table.ts'
import { usageError } from './usage.ts'

export const parseOptions = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  'no-color': { type: 'boolean' },
  color: { type: 'boolean' },
  json: { type: 'boolean' },
  offline: { type: 'boolean' },
  ref: { type: 'string' },
  path: { type: 'string' },
  scope: { type: 'string' },
  host: { type: 'string', multiple: true },
  'dry-run': { type: 'boolean' },
  name: { type: 'string' },
  home: { type: 'string' },
} as const

const globals = ['help', 'version', 'color', 'no-color']

function optionName(label: string): string {
  return label.split(' ', 1)[0]!.slice(2)
}

function formOptions(command: Command, subcommand?: string): string[] {
  const forms = command.forms.filter(
    (form) => form.label.split(' ')[1] === subcommand,
  )

  const active = forms.length ? forms : command.forms

  return active.flatMap((form) =>
    'options' in form ? form.options.map(([label]) => optionName(label)) : [],
  )
}

function supportedForms(name: string): string[] {
  const profile = profileOptions.some(([label]) => optionName(label) === name)

  return commands.flatMap((command) =>
    command.forms.flatMap((form) => {
      const takesOption =
        (profile && command.name !== 'scope') ||
        ('options' in form &&
          form.options.some(([label]) => optionName(label) === name))

      return takesOption ? [`atlas ${form.label.split(' <')[0]}`] : []
    }),
  )
}

export function validateOptions(
  tokens: ParsedArguments['tokens'],
  command: Command | undefined,
  subcommand: string | undefined,
): boolean {
  const allowed = new Set(globals)

  if (command) {
    for (const name of formOptions(command, subcommand)) allowed.add(name)

    if (command.name !== 'scope')
      for (const [label] of profileOptions) allowed.add(optionName(label))
  }

  const version = tokens.some(
    (token) => token.kind === 'option' && token.name === 'version',
  )

  for (const token of tokens) {
    if (token.kind !== 'option') continue

    const { name, rawName, value, inlineValue } = token

    if (!Object.hasOwn(parseOptions, name)) {
      usageError(`Unknown option ${rawName}.`, command, {
        suggestions: suggest(
          rawName,
          Object.entries(parseOptions).flatMap(([name, option]) =>
            'short' in option
              ? [`--${name}`, `-${option.short}`]
              : [`--${name}`],
          ),
          new Set([...allowed].map((name) => `--${name}`)),
        ),
      })

      return false
    }

    const option = parseOptions[name as keyof typeof parseOptions]

    if (
      option.type === 'string' &&
      (value === undefined ||
        (!inlineValue && value !== '-' && value.startsWith('-')))
    ) {
      usageError(`Option ${rawName} needs a value.`, command)

      return false
    }

    if (option.type === 'boolean' && value !== undefined) {
      usageError(`Option ${rawName} takes no value.`, command)

      return false
    }

    if (version || allowed.has(name)) continue

    const example = command?.forms.find(
      ({ label }) =>
        label.split(' ')[1] === subcommand &&
        !label.split(' ')[1]?.startsWith('<'),
    )

    const invocation = example?.label.split(' <')[0] ?? command?.name
    const label = invocation ? `atlas ${invocation}` : 'atlas'
    const supported = supportedForms(name)
    const choices = new Intl.ListFormat('en').format(supported)

    usageError(`${label} does not take ${rawName}.`, command, {
      why: `${rawName} works with ${choices}.`,
      next: [],
    })

    return false
  }

  return true
}
