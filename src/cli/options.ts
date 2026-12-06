import { suggest } from '../errors/index.ts'
import { mark } from '../output/index.ts'
import { type ParsedArguments } from './arguments.ts'
import {
  commands,
  commandProfileOptions,
  profileOptions,
  type Command,
} from './command-table.ts'
import { usageError } from './usage.ts'

export const parseOptions = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  'no-input': { type: 'boolean' },
  'no-color': { type: 'boolean' },
  color: { type: 'boolean' },
  json: { type: 'boolean' },
  offline: { type: 'boolean' },
  ref: { type: 'string' },
  path: { type: 'string' },
  scope: { type: 'string' },
  host: { type: 'string', multiple: true },
  env: { type: 'string', multiple: true },
  'dry-run': { type: 'boolean' },
  apply: { type: 'boolean' },
  check: { type: 'boolean' },
  diff: { type: 'boolean' },
  'diff-text': { type: 'boolean' },
  interactive: { type: 'boolean', short: 'i' },
  name: { type: 'string' },
  home: { type: 'string' },
  occurrence: { type: 'string' },
} as const

const globals = ['help', 'version', 'color', 'no-color', 'no-input']

function optionName(label: string): string {
  const long = label.slice(label.indexOf('--'))

  return long.split(' ', 1)[0]!.slice(2)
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
  return commands.flatMap((command) => {
    const matching = command.forms.filter(
      (form) =>
        'options' in form &&
        form.options.some(([label]) => optionName(label) === name),
    )

    if (matching.some(({ label }) => label === command.name))
      return [`atlas ${command.name}`]

    return matching.map(({ label }) => `atlas ${label.split(/ [<[]/, 1)[0]}`)
  })
}

function misplacedReason(
  name: string,
  rawName: string,
  command: Command | undefined,
): string {
  if (name === 'scope' && command?.name === 'mcp')
    return 'MCP tools take scope as a tool input.'

  if (profileOptions.some(([label]) => optionName(label) === name)) {
    return command?.name === 'scope'
      ? 'Per-path scopes apply only to the current project.'
      : '--scope and --home apply to project and user profile commands.'
  }

  const choices = new Intl.ListFormat('en').format(supportedForms(name))

  return `${rawName} works with ${choices}.`
}

function allowedOptions(
  command: Command | undefined,
  subcommand: string | undefined,
): Set<string> {
  const allowed = new Set(globals)

  if (command) {
    for (const name of formOptions(command, subcommand)) allowed.add(name)

    for (const [label] of commandProfileOptions(command))
      allowed.add(optionName(label))
  }

  return allowed
}

// Rejects an option Atlas does not know and a missing or extra value. These
// errors hold for any command, so they come before the command check.
export function validateOptionSyntax(
  tokens: ParsedArguments['tokens'],
  command: Command | undefined,
  subcommand: string | undefined,
): boolean {
  for (const token of tokens) {
    if (token.kind !== 'option') continue

    const { name, rawName, value, inlineValue } = token

    if (!Object.hasOwn(parseOptions, name)) {
      if (
        name === 'yes' &&
        command?.name === 'update' &&
        tokens.some(
          (other) => other.kind === 'option' && other.name === 'interactive',
        )
      ) {
        usageError('atlas update -i does not take --yes.', command, {
          next: [
            [
              'Run ',
              mark('command', 'atlas update'),
              ' to update without prompting.',
            ],
          ],
        })

        return false
      }

      // Every short flag is one letter, so a mistyped one is never a clue.
      const suggestions = rawName.startsWith('--')
        ? suggest(
            name,
            Object.keys(parseOptions).filter(
              (option) => command?.name !== 'add' || option !== 'json',
            ),
            allowedOptions(command, subcommand),
          ).map((option) => `--${option}`)
        : []

      usageError(`Unknown option ${rawName}.`, command, { suggestions })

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
  }

  return true
}

// Rejects a known option that the command does not take. --version accepts
// any option, as it prints the version and ignores the rest.
export function validateOptionPlacement(
  tokens: ParsedArguments['tokens'],
  command: Command | undefined,
  subcommand: string | undefined,
): boolean {
  const version = tokens.some(
    (token) => token.kind === 'option' && token.name === 'version',
  )

  if (version) return true

  const allowed = allowedOptions(command, subcommand)

  for (const token of tokens) {
    if (token.kind !== 'option' || allowed.has(token.name)) continue
    if (
      token.name === 'json' &&
      command?.name === 'add' &&
      subcommand === undefined
    )
      continue

    const example = command?.forms.find(
      ({ label }) =>
        label.split(' ')[1] === subcommand &&
        !label.split(' ')[1]?.startsWith('<'),
    )

    const invocation = example?.label.split(/ [<[]/, 1)[0] ?? command?.name
    const label = invocation ? `atlas ${invocation}` : 'atlas'

    usageError(`${label} does not take ${token.rawName}.`, command, {
      why: misplacedReason(token.name, token.rawName, command),
      next: [],
    })

    return false
  }

  return true
}
