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

  const count = positionals.length
  let validArity = count === 1

  if (command.name === 'source' || togglesRules) validArity = count === 4
  if (command.name === 'skill') validArity = count === 3

  if (command.name === 'remove' || command.name === 'completion') {
    validArity = count === 2
  }

  if (command.name === 'scope') {
    validArity =
      (pack === 'list' && count === 2) || (pack === 'remove' && count === 3)
  }

  if (command.name === 'pack') {
    validArity =
      pack === 'validate' &&
      (count === 2 || (count === 3 && positionals[2] !== ''))
  }

  if (command.name === 'explain') validArity = count <= 2
  if (command.name === 'add' || command.name === 'update') validArity = true

  if (!validArity) {
    const label =
      command.name === 'rules'
        ? togglesRules
          ? `rules ${pack} <pack> <heading>`
          : 'rules'
        : undefined

    const usage = commandUsage(command, label, values.interactive ?? false)

    usageError(`Usage: atlas ${usage}.`, command)

    return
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

  const projectHomeOverride =
    values.home !== undefined && scope !== 'user' && command.name !== 'hosts'

  if (projectHomeOverride) {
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
