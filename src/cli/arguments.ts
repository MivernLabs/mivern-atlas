import { parseArgs } from 'node:util'
import { portablePath } from '../files/index.ts'
import { type Scope } from '../hosts/index.ts'
import { commands, commandUsage, type Command } from './command-table.ts'
import { printHelp, usageError } from './usage.ts'

const parseOptions = {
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

type ParsedArguments = ReturnType<
  typeof parseArgs<{
    args: string[]
    options: typeof parseOptions
    allowPositionals: true
  }>
>

export function readArguments(): ParsedArguments | undefined {
  const args = Bun.argv.slice(2)

  for (const arg of args) {
    if (arg === '--') break
    if (arg === '--no-color') process.env.NO_COLOR = '1'
    if (arg === '--color') process.env.FORCE_COLOR = '1'
  }

  try {
    return parseArgs({
      args,
      options: parseOptions,
      allowPositionals: true,
    })
  } catch (error) {
    usageError(error instanceof Error ? error.message : String(error))
  }
}

// Whether Atlas runs with no command, so the color flags alone still count
// as a bare run, as NO_COLOR=1 does.
export function isBareInvocation(): boolean {
  return Bun.argv
    .slice(2)
    .every((arg) => arg === '--color' || arg === '--no-color')
}

type Arguments = ParsedArguments

export type Invocation = {
  command: Command
  values: Arguments['values']
  positionals: string[]
  scope: Scope
}

export function validateArguments(args: Arguments): Invocation | undefined {
  const { values, positionals } = args
  const [name, pack] = positionals
  const command = commands.find((item) => item.name === name)

  if (name !== undefined && !command) {
    usageError(`Unknown command "${name}".`)

    return
  }

  if (values.json && command?.name !== 'doctor' && command?.name !== 'hosts') {
    return usageError(
      '--json is supported by atlas doctor and atlas hosts.',
      command,
    )
  }

  if (values.offline && command?.name !== 'sync')
    return usageError('--offline is supported by atlas sync.', command)

  if (
    values.ref !== undefined &&
    command?.name !== 'source' &&
    command?.name !== 'skill'
  ) {
    return usageError(
      '--ref is supported by atlas source add and atlas skill add.',
      command,
    )
  }

  if (
    values.path !== undefined &&
    command?.name !== 'source' &&
    command?.name !== 'skill' &&
    command?.name !== 'add' &&
    command?.name !== 'remove'
  ) {
    return usageError(
      '--path is supported by atlas add, atlas remove, atlas source add and atlas skill add.',
      command,
    )
  }

  if (
    (values.host !== undefined || values.name !== undefined) &&
    command?.name !== 'skill'
  ) {
    return usageError(
      '--host is supported by atlas skill add and atlas skill remove. --name is supported by atlas skill add.',
      command,
    )
  }

  if (
    values['dry-run'] &&
    command?.name !== 'skill' &&
    command?.name !== 'sync'
  ) {
    return usageError(
      '--dry-run is supported by atlas sync, atlas skill add and atlas skill remove.',
      command,
    )
  }

  if (
    command?.name === 'scope' &&
    (values.scope !== undefined || values.home !== undefined)
  ) {
    return usageError(
      'Per-path scopes apply only to the current project.',
      command,
    )
  }

  if ((values.scope !== undefined || values.home !== undefined) && !command) {
    return usageError(
      '--scope and --home apply to project and user profile commands.',
      command,
    )
  }

  if (values.help || !command) {
    printHelp(command)

    return
  }

  const expectedArgs =
    command.name === 'source'
      ? 4
      : command.name === 'skill'
        ? 3
        : command.name === 'add' || command.name === 'remove'
          ? 2
          : 1

  const validScopeArgs =
    (pack === 'list' && positionals.length === 2) ||
    (pack === 'remove' && positionals.length === 3)

  if (
    command.name === 'scope'
      ? !validScopeArgs
      : positionals.length !== expectedArgs
  ) {
    usageError(`Usage: atlas ${commandUsage(command)}.`, command)

    return
  }

  const scope = values.scope ?? 'project'

  if (scope !== 'project' && scope !== 'user')
    return usageError('Pass --scope project or --scope user.', command)

  if (
    scope === 'user' &&
    (command.name === 'add' || command.name === 'remove') &&
    values.path !== undefined
  ) {
    return usageError(
      '--path is only supported for project pack selections.',
      command,
    )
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
