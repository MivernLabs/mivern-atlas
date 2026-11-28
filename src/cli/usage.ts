import { version } from '../../package.json'

const profileOptions = '[--scope <project|user>] [--home <dir>]'

export const commands = [
  {
    name: 'init',
    usage: `init ${profileOptions}`,
    description: 'Set up project or personal guidance',
  },
  {
    name: 'add',
    usage: `add <pack> [--path <scope>] ${profileOptions}`,
    description:
      'Select a bundled or sourced pack, optionally at @version, or a local descriptor',
  },
  {
    name: 'remove',
    usage: `remove <pack> [--path <scope>] ${profileOptions}`,
    description: 'Remove a pack selection and sync guidance',
  },
  {
    name: 'scope',
    usage: 'scope list | atlas scope remove <path>',
    description:
      'List scoped packs and rules or remove a scope and its managed guidance',
  },
  {
    name: 'source',
    usage: `source add <alias> <path-or-repo> [--ref <revision>] [--path <dir>] ${profileOptions}`,
    description:
      'Register a local catalog or a GitHub catalog pinned to a commit',
  },
  {
    name: 'sync',
    usage: `sync ${profileOptions} [--offline] [--dry-run]`,
    description:
      'Restore root and scoped guidance and skills from pinned content',
  },
  {
    name: 'update',
    usage: `update ${profileOptions}`,
    description:
      'Advance root and scoped pins to the latest available pack versions',
  },
  {
    name: 'doctor',
    usage: `doctor ${profileOptions} [--json]`,
    description:
      'Check pins, guidance and size budgets across scopes, and skill duplicates',
  },
  {
    name: 'hosts',
    usage: `hosts ${profileOptions} [--json]`,
    description:
      'List host detection, instruction paths and skill destinations',
  },
  {
    name: 'skill',
    usage: `skill add <source> ${profileOptions} [--host <id|all>] [--name <folder>] [--ref <revision>] [--path <dir>] [--dry-run] | atlas skill remove <name> ${profileOptions} [--host <id|all>] [--dry-run]`,
    description:
      'Install a skill from a pack, local directory or GitHub, or remove an installed skill',
  },
] as const

export type Command = (typeof commands)[number]

export function commandHelp(command: Command): string {
  const parts = [`Usage: atlas ${command.usage}\n\n${command.description}`]

  if (command.name === 'add')
    parts.push(
      'Examples:\n  atlas add react@1.0.0\n  atlas add rails --path control-plane\n  atlas add team/review\n  atlas add ./packs/react/1.0.0.json',
    )
  if (command.name === 'scope')
    parts.push(
      'Scope paths are relative to the project root. Author rules in .atlas/scopes/<path>/*.md. Sync and update include all scopes. Removal preserves authored guidance and rule files.',
    )
  if (command.name === 'doctor')
    parts.push(
      "In a project, doctor also fails when a folder's AGENTS.md keeps the section of a scope that atlas.json no longer selects. In a Git work tree it checks the AGENTS.md files that git ls-files lists as tracked or untracked and not ignored. Otherwise it walks the project, skipping unreadable folders, links, .git, .atlas, .agents, .claude, node_modules and the contents of nested Atlas projects.",
    )
  if (command.name === 'skill')
    parts.push(
      "Options: repeat --host to select hosts. Project scope defaults to all hosts. User scope defaults to the profile's hosts array, or to detected hosts when the profile has none. Run atlas hosts for supported IDs. Use --name to pick one skill folder from a pack with multiple skills, --ref and --path for a GitHub repository, or --home to override the user home directory.\nRemove takes the skill name from SKILL.md. Without --host it removes the selection, its lock entry, its install records and the copies Atlas created. It keeps a folder Atlas adopted without an existing marker and the skill's source folder, and removes only the marker Atlas added. With --host it removes only the copies those hosts alone read. It refuses to delete an edited copy, and keeps every copy when the lock entry is missing or stale.\nExamples:\n  atlas skill add react@1.0.0 --scope project --host codex --host claude\n  atlas skill remove remote-data-ownership --dry-run",
    )

  return parts.join('\n\n')
}

export function printHelp(command?: Command): void {
  console.log(`Mivern Atlas ${version}, versioned agent guidance\n`)

  if (command) {
    console.log(commandHelp(command))

    return
  }

  console.log('Usage: atlas <command> [options]\n')

  // A command with several forms lists each on its own line, as the other
  // commands do, and describes them after the last form.
  for (const item of commands) {
    const forms = item.usage.split(' | atlas ')
    const last = forms.pop()!

    for (const form of forms) console.log(`  ${form}`)
    console.log(`  ${last.padEnd(17)} ${item.description}`)
  }

  console.log('\nOptions: -h, --help, -v, --version\nExample: atlas add react')
}

export function usageError(message: string, command?: Command): undefined {
  console.error(
    `atlas ${version}: ${message} Run atlas${command ? ` ${command.name}` : ''} --help for usage.`,
  )

  process.exitCode = 2
}
