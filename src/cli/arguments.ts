import { parseArgs } from 'node:util'
import { errorMessage, suggest } from '../errors/index.ts'
import { mark } from '../output/index.ts'
import { portablePath } from '../files/index.ts'
import { validateScopePath } from '../manifest/index.ts'
import { type Scope } from '../hosts/index.ts'
import { commands, commandUsage, type Command } from './command-table.ts'
import { printHelp, usageError } from './usage.ts'
import {
  parseOptions,
  validateOptionPlacement,
  validateOptionSyntax,
} from './options.ts'

export function readArguments(): ParsedArguments {
  const args = Bun.argv.slice(2)

  const parsed = parseArgs({
    args,
    options: parseOptions,
    allowPositionals: true,
    strict: false,
    tokens: true,
  })

  for (const token of parsed.tokens) {
    if (token.kind !== 'option' || token.value !== undefined) continue
    if (token.name === 'no-color') process.env.NO_COLOR = '1'
    if (token.name === 'color') process.env.FORCE_COLOR = '1'
  }

  return parsed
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
}

export function validateArguments(
  args: ParsedArguments,
): Invocation | undefined {
  const { positionals } = args
  const [name, pack] = positionals
  const command = commands.find((item) => item.name === name)

  if (!validateOptionSyntax(args.tokens, command, pack)) return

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

  if (!validateOptionPlacement(args.tokens, command, pack)) return

  if (values.version) return

  if (values.help || !command) {
    printHelp(command)

    return
  }

  const togglesRules =
    command.name === 'rules' && (pack === 'enable' || pack === 'disable')

  const catalogCommand = command.name === 'source' || command.name === 'skill'

  const catalogForm = catalogCommand
    ? command.forms.find(({ label }) => label.split(' ')[1] === pack)
    : undefined

  const expectedArgs =
    catalogForm !== undefined
      ? catalogForm.label.split(' ').length
      : command.name === 'source' || togglesRules
        ? 4
        : command.name === 'skill'
          ? 3
          : command.name === 'remove' || command.name === 'completion'
            ? 2
            : 1

  const validScopeArgs =
    (pack === 'list' && positionals.length === 2) ||
    (pack === 'remove' && positionals.length === 3)

  const validPackArgs =
    pack === 'validate' &&
    (positionals.length === 2 ||
      (positionals.length === 3 && positionals[2] !== ''))

  if (
    command.name === 'scope'
      ? !validScopeArgs
      : command.name === 'pack'
        ? !validPackArgs
        : command.name !== 'add' &&
          command.name !== 'update' &&
          (catalogForm?.label.endsWith('...]')
            ? positionals.length < expectedArgs - 1
            : positionals.length !== expectedArgs)
  ) {
    const label =
      command.name === 'rules'
        ? togglesRules
          ? `rules ${pack} <pack> <heading>`
          : 'rules'
        : catalogForm?.label

    const usage = commandUsage(command, label, values.interactive ?? false)

    usageError(`Usage: atlas ${usage}.`, command)

    return
  }

  const occurrence = values.occurrence

  if (
    occurrence !== undefined &&
    (!/^[0-9]+$/.test(occurrence) ||
      !Number.isSafeInteger(Number(occurrence)) ||
      Number(occurrence) < 1)
  )
    return usageError('--occurrence must be a positive integer.', command)

  const scope = values.scope ?? 'project'

  if (scope !== 'project' && scope !== 'user')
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

  if (
    scope === 'user' &&
    ['add', 'remove', 'update', 'packs'].includes(command.name) &&
    values.path !== undefined
  ) {
    return usageError(
      '--path is only supported for project pack selections.',
      command,
    )
  }

  if (command.name === 'rules' && values.path !== undefined) {
    if (scope === 'user')
      return usageError('--path requires project scope.', command)

    try {
      validateScopePath(portablePath(values.path))
    } catch (error) {
      return usageError(errorMessage(error), command)
    }
  }

  if (
    values.home !== undefined &&
    scope !== 'user' &&
    command.name !== 'hosts'
  ) {
    return usageError(
      '--home requires --scope user except when listing hosts.',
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

  return { command, ...typed, scope }
}
