import { parseArgs } from 'node:util'
import { errorMessage, suggest } from '../errors/index.ts'
import { mark } from '../output/index.ts'
import { portablePath } from '../files/index.ts'
import { validateScopePath } from '../manifest/index.ts'
import { type Scope } from '../hosts/index.ts'
import { type ColorPreference } from '../terminal/index.ts'
import { commands, commandUsage, type Command } from './command-table.ts'
import { printHelp, usageError } from './usage.ts'
import {
  parseOptions,
  validateOptionPlacement,
  validateOptionSyntax,
} from './options.ts'

export function readArguments(): ParsedArguments {
  const args = Bun.argv.slice(2)

  return parseArgs({
    args,
    options: parseOptions,
    allowPositionals: true,
    strict: false,
    tokens: true,
  })
}

export type ParsedArguments = ReturnType<
  typeof parseArgs<{
    args: string[]
    options: typeof parseOptions
    allowPositionals: true
    strict: false
    tokens: true
  }>
>

export function readColorPreference(
  tokens: ParsedArguments['tokens'],
): ColorPreference | undefined {
  const flag = tokens.findLast(
    (token) =>
      token.kind === 'option' &&
      token.value === undefined &&
      (token.name === 'color' || token.name === 'no-color'),
  )

  if (flag?.kind === 'option') return flag.name === 'color' ? 'always' : 'never'
}

// These flags change how Atlas runs without choosing a command.
export function isBareInvocation(): boolean {
  return Bun.argv
    .slice(2)
    .every(
      (arg) =>
        arg === '--color' || arg === '--no-color' || arg === '--no-input',
    )
}

// validateOptionSyntax checks every token before the parsed values reach a handler.
type ValidatedValues = ReturnType<
  typeof parseArgs<{ options: typeof parseOptions }>
>['values']

export type Invocation = {
  command: Command
  values: ValidatedValues
  positionals: string[]
  scope: Scope
  mcpCommand: readonly string[]
}

export function validateArguments(
  args: ParsedArguments,
): Invocation | undefined {
  const { positionals } = args
  const [name, action] = positionals
  const command = commands.find((item) => item.name === name)

  if (!validateOptionSyntax(args.tokens, command, action)) return

  const values = args.values as ValidatedValues

  // An unknown command explains more than an option it does not take, so it
  // is reported first. --version still prints the version after any command.
  if (name !== undefined && !command && !values.version) {
    return usageError(`Unknown command "${name}".`, undefined, {
      suggestions:
        name === 'complete'
          ? ['completion']
          : suggest(
              name,
              commands.map(({ name }) => name),
            ),
    })
  }

  if (!validateOptionPlacement(args.tokens, command, action)) return

  if (values.version) return

  const actionForm = command?.forms.find(
    (form) => 'action' in form && form.action === action,
  )

  if (values.help || !command) {
    printHelp(command, actionForm)

    return
  }

  const form = actionForm ?? command.forms.find((entry) => !('action' in entry))

  let positionals = args.positionals
  let mcpCommand: string[] = []

  if (command.name === 'mcp' && action === 'add') {
    const separator = args.tokens.find(
      ({ kind }) => kind === 'option-terminator',
    )

    if (separator !== undefined) {
      const before: string[] = []
      const after: string[] = []

      for (const token of args.tokens) {
        if (token.kind !== 'positional') continue

        const side = token.index < separator.index ? before : after
        side.push(token.value)
      }

      // A name beginning with '-' can follow a separate option terminator.
      if (
        before.length === 2 &&
        after[0]?.startsWith('-') &&
        after[1] === '--'
      ) {
        before.push(after[0])
        after.splice(0, 2)
      }

      positionals = before
      mcpCommand = after
    }

    if (mcpCommand.length === 0)
      return usageError(
        'Pass the MCP server command and its arguments after --.',
        command,
      )
  }

  const count = positionals.length - (form && 'action' in form ? 2 : 1)
  const bounds = form?.operands

  let validOperands = false

  if (typeof bounds === 'number') {
    validOperands = count === bounds
  } else if (bounds !== undefined) {
    const [min, max] = bounds
    validOperands = count >= min && (max === undefined || count <= max)
  }

  if (!validOperands || (command.name === 'pack' && positionals[2] === '')) {
    const usage = commandUsage(
      command,
      form?.label,
      values.interactive ?? false,
    )

    return usageError(`Usage: atlas ${usage}.`, command)
  }

  const occurrence = values.occurrence

  const invalidOccurrence =
    occurrence !== undefined &&
    (!/^[0-9]+$/.test(occurrence) ||
      !Number.isSafeInteger(Number(occurrence)) ||
      Number(occurrence) < 1)

  if (invalidOccurrence) {
    return usageError('--occurrence must be a positive integer.', command)
  }

  const scope = values.scope ?? 'project'

  if (scope !== 'project' && scope !== 'user') {
    return usageError(`Unknown --scope value "${scope}".`, command, {
      suggestions: suggest(scope, ['project', 'user']),
      next: [
        [
          'Pass ',
          mark('command', '--scope project'),
          ' or ',
          mark('command', '--scope user'),
          '.',
        ],
      ],
    })
  }

  const userPackPath =
    scope === 'user' &&
    ['add', 'remove', 'update', 'packs'].includes(command.name) &&
    values.path !== undefined

  if (userPackPath) {
    return usageError(
      '--path is only supported for project pack selections.',
      command,
    )
  }

  if (command.name === 'import' && values.apply && values['dry-run']) {
    return usageError('Choose either --apply or --dry-run.', command)
  }

  if (
    (command.name === 'rules' || command.name === 'import') &&
    values.path !== undefined
  ) {
    if (scope === 'user') {
      return usageError('--path requires project scope.', command)
    }

    try {
      validateScopePath(portablePath(values.path))
    } catch (error) {
      return usageError(errorMessage(error), command)
    }
  }

  if (
    values.home !== undefined &&
    scope !== 'user' &&
    command.name !== 'hosts' &&
    command.name !== 'mcp' &&
    !(command.name === 'source' && (action === 'remove' || action === 'update'))
  ) {
    return usageError(
      '--home requires --scope user except with atlas hosts, atlas mcp, atlas source update or atlas source remove.',
      command,
    )
  }

  // A user on Windows may type a scope or repository path with backslashes.
  // Atlas validates, stores and shows it with "/".
  const typed = {
    values:
      values.path === undefined
        ? values
        : { ...values, path: portablePath(values.path) },
    positionals:
      command.name === 'scope'
        ? positionals.map((value) => portablePath(value))
        : positionals,
  }

  return { command, ...typed, scope, mcpCommand }
}
