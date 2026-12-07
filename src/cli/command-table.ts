import { shellSetup } from './completion/shells.ts'

type HelpRow = readonly [label: string, description: string]

const scopeOption = [
  '--scope <project|user>',
  'Choose project (default) or user scope',
] as const

const homeOption = ['--home <dir>', 'Override the home directory'] as const

export const commonOptions: readonly HelpRow[] = [
  ['--no-input', 'Never prompt'],
  ['--no-color', 'Turn off color. Overrides NO_COLOR and FORCE_COLOR'],
  ['--color', 'Force color. Overrides NO_COLOR and FORCE_COLOR'],
  ['-h, --help', 'Show help for Atlas or a command'],
  ['-v, --version', 'Print the Atlas version'],
]

export const profileOptions = [scopeOption, homeOption]

const scopePath = [
  '--path <scope>',
  'Select a per-path scope in the project',
] as const

const ref = [
  '--ref <revision>',
  'Resolve a GitHub commit, tag or branch to a commit',
] as const

const host = [
  '--host <id|all>',
  'Target one host or all hosts. Repeat to target more than one host',
] as const

const dryRun = ['--dry-run', 'Preview changes without applying them'] as const

const toggleOptions = [
  ['--occurrence <N>', 'Choose the 1-based occurrence of a repeated heading'],
  scopePath,
  ['--json', 'Print the toggle result as JSON'],
] as const

export type CommandForm = {
  readonly label: string
  readonly trailing?: string
  readonly action?: string
  readonly operands: number | readonly [min: number, max?: number]
  readonly description?: string
  readonly options?: readonly HelpRow[]
}

type CommandNote =
  | string
  | readonly {
      readonly text: string
      readonly actions?: readonly string[]
    }[]

type CommandDefinition = {
  readonly name: string
  readonly description: string
  readonly forms: readonly CommandForm[]
  readonly examples: readonly string[]
  readonly notes?: readonly CommandNote[]
}

export const commands = [
  {
    name: 'init',
    description: 'Set up project or personal guidance',
    forms: [{ label: 'init', operands: 0 }],
    examples: ['atlas init', 'atlas init --scope user'],
  },
  {
    name: 'import',
    description: 'Bring existing agent instructions into Atlas rules',
    forms: [
      {
        label: 'import',
        operands: 0,
        options: [
          scopePath,
          dryRun,
          ['--apply', 'Create the rule files'],
          ['--json', 'Print the import result as JSON'],
        ],
      },
    ],
    notes: ['Atlas previews by default and leaves source files in place.'],
    examples: ['atlas import --dry-run', 'atlas import --apply'],
  },
  {
    name: 'add',
    description: 'Select packs and sync guidance',
    forms: [{ label: 'add [<pack>...]', operands: [0], options: [scopePath] }],
    notes: [
      'Run without pack names to choose from the catalog in a terminal.',
      'Pass a bundled pack name, a sourced pack name or a local descriptor ending in .json. Add @version to a pack name to choose an exact version.',
    ],
    examples: [
      'atlas add',
      'atlas add react typescript',
      'atlas add react@1.0.0',
      'atlas add rails --path control-plane',
      'atlas add team/review',
      'atlas add ./packs/react/1.0.0.json',
    ],
  },
  {
    name: 'remove',
    description: 'Remove a pack selection and sync guidance',
    forms: [{ label: 'remove <pack>', operands: 1, options: [scopePath] }],
    examples: ['atlas remove react', 'atlas remove rails --path control-plane'],
  },
  {
    name: 'update',
    description:
      'Advance root and scoped pins to the latest available versions',
    forms: [
      {
        label: 'update [<pack>...]',
        operands: [0],
        options: [
          ['--path <scope>', 'Limit updates to a configured project scope'],
          ['-i, --interactive', 'Choose which pack pins to update'],
          dryRun,
          ['--json', 'Print the preview as JSON. Requires --dry-run'],
        ],
      },
    ],
    examples: [
      'atlas update',
      'atlas update -i',
      'atlas update core --path apps/web',
      'atlas update --dry-run --json',
      'atlas update --scope user',
    ],
  },
  {
    name: 'sync',
    description: 'Restore selected guidance, skills and MCP servers',
    forms: [
      {
        label: 'sync',
        operands: 0,
        options: [
          ['--offline', 'Read GitHub resources from the verified local cache'],
          dryRun,
          ['--check', 'Exit with code 3 if sync would change files'],
          ['--diff', 'List planned file changes without applying them'],
          ['--diff-text', 'Include text diffs. Requires --diff'],
          ['--json', 'Print the preview as JSON. Requires a preview flag'],
        ],
      },
    ],
    examples: [
      'atlas sync',
      'atlas sync --offline --dry-run',
      'atlas sync --check --diff',
    ],
  },
  {
    name: 'doctor',
    description: 'Check pins, guidance, skills and MCP servers',
    forms: [
      {
        label: 'doctor',
        operands: 0,
        options: [['--json', 'Print diagnostics as JSON']],
      },
    ],
    notes: [
      'Doctor checks for leftover scoped guidance in AGENTS.md. In a Git work tree it checks tracked files and untracked files that Git does not ignore.',
      'Outside Git it walks the project, including nested Atlas projects. It skips unreadable folders, links, .git, .atlas, .agents, .claude and node_modules.',
    ],
    examples: ['atlas doctor', 'atlas doctor --json'],
  },
  {
    name: 'explain',
    description: 'Show which guidance and skills apply at a path',
    forms: [
      {
        label: 'explain [<path>]',
        operands: [0, 1],
        options: [host, ['--json', 'Print guidance and provenance as JSON']],
      },
    ],
    notes: [
      'The path defaults to the current directory. Atlas reads local state and caches without writing or using the network.',
      'Project scope defaults to all hosts. User scope defaults to the hosts in the profile or to detected hosts.',
    ],
    examples: [
      'atlas explain',
      'atlas explain apps/web --host codex --host claude',
      'atlas explain --scope user --json',
    ],
  },
  {
    name: 'mcp',
    description: 'Manage MCP servers and serve Atlas tools',
    forms: [
      {
        label: 'mcp add <name>',
        trailing: '-- <command> [args...]',
        action: 'add',
        operands: 1,
        description: 'Select a stdio MCP server and apply it to hosts',
        options: [
          [
            '--host <id|all>',
            'Target one host or all hosts that support MCP management in this scope. Repeat to select more hosts',
          ],
          [
            '--env <NAME>',
            'Pass an environment variable by name. Repeat for more names',
          ],
          ...profileOptions,
          dryRun,
        ],
      },
      {
        label: 'mcp remove <name>',
        action: 'remove',
        operands: 1,
        description: 'Remove an MCP selection and eligible host entries',
        options: [...profileOptions, dryRun],
      },
      {
        label: 'mcp list',
        action: 'list',
        operands: 0,
        description: 'List selected MCP servers',
        options: [
          ...profileOptions,
          ['--json', 'Print selected MCP servers as JSON'],
        ],
      },
      {
        label: 'mcp serve',
        action: 'serve',
        operands: 0,
        description: 'Start the Atlas MCP server over stdio',
        options: [homeOption],
      },
    ],
    notes: [
      [
        {
          actions: ['add'],
          text: 'Pass the stdio command and each argument after --. Pass environment variable names with --env.',
        },
      ],
      [
        {
          actions: ['add', 'remove', 'list'],
          text: 'Run project management commands in the Atlas project root.',
        },
      ],
      [
        {
          actions: ['serve'],
          text: 'Start atlas mcp serve in the Atlas project or one of its subdirectories.',
        },
      ],
      [
        {
          actions: ['serve'],
          text: 'The server exposes explain, rules, doctor and propose_rule over standard input and output.',
        },
      ],
    ],
    examples: [
      'atlas mcp add tools --host claude --env TOOLS_TOKEN -- node tools.js',
      'atlas mcp list --json',
      'atlas mcp remove tools --dry-run',
      'atlas mcp serve',
    ],
  },
  {
    name: 'scope',
    description: 'List or remove per-path scopes',
    forms: [
      {
        label: 'scope list',
        action: 'list',
        operands: 0,
        description: 'List per-path scopes in the project',
        options: [['--json', 'Print scopes as JSON']],
      },
      {
        label: 'scope remove <path>',
        action: 'remove',
        operands: 1,
        description: 'Remove a per-path scope and its managed guidance',
      },
    ],
    notes: [
      [
        {
          text: 'Scope paths are relative to the project root. Author rules in .atlas/scopes/<path>/*.md. Sync and update include all scopes.',
        },
        {
          actions: ['remove'],
          text: 'Removal preserves authored guidance and rule files.',
        },
      ],
    ],
    examples: ['atlas scope list', 'atlas scope remove apps/web'],
  },
  {
    name: 'source',
    description: 'Manage local and GitHub catalogs',
    forms: [
      {
        label: 'source add <alias> <path-or-repo>',
        action: 'add',
        operands: 2,
        description: 'Register a local or GitHub catalog',
        options: [
          ref,
          [
            '--path <dir>',
            'Choose a catalog directory within the GitHub repository',
          ],
        ],
      },
      {
        label: 'source list',
        action: 'list',
        operands: 0,
        description: 'List configured catalog sources',
        options: [['--json', 'Print sources as JSON']],
      },
      {
        label: 'source update <alias>',
        action: 'update',
        operands: 1,
        description:
          'Move a GitHub catalog to a commit that preserves all pins',
        options: [ref, dryRun],
      },
      {
        label: 'source remove <alias>',
        action: 'remove',
        operands: 1,
        description: 'Remove an unused catalog alias',
      },
    ],
    examples: [
      'atlas source add team ./catalog',
      'atlas source list --json',
      'atlas source update team --ref main --dry-run',
      'atlas source remove team',
      'atlas source add team https://github.com/acme/guidance --ref main --path packs',
    ],
  },
  {
    name: 'skill',
    description: 'Manage selected skills and their host copies',
    forms: [
      {
        label: 'skill add <source>',
        action: 'add',
        operands: 1,
        description: 'Install a skill from a pack, local directory or GitHub',
        options: [
          host,
          [
            '--name <folder>',
            'Select one skill from a pack by its folder name',
          ],
          ref,
          [
            '--path <dir>',
            'Choose the folder containing SKILL.md in the GitHub repository',
          ],
          dryRun,
        ],
      },
      {
        label: 'skill list',
        action: 'list',
        operands: 0,
        description: 'List selected skills, their revisions and hosts',
        options: [['--json', 'Print selected skills as JSON']],
      },
      {
        label: 'skill update [<name>...]',
        action: 'update',
        operands: [0],
        description: 'Refresh selected skills from their recorded sources',
        options: [ref, dryRun],
      },
      {
        label: 'skill remove <name>',
        action: 'remove',
        operands: 1,
        description: 'Remove a skill selection and eligible copies',
        options: [host, dryRun],
      },
    ],
    notes: [
      [
        {
          actions: ['add'],
          text: 'With a direct GitHub URL, pass both --ref and --path.',
        },
        {
          actions: ['update'],
          text: 'For `skill update`, pass --ref and Atlas reuses the recorded path.',
        },
      ],
      [
        {
          actions: ['add', 'remove'],
          text: 'Project scope defaults to all hosts. User scope defaults to the hosts in the profile or to detected hosts. Run atlas hosts for supported IDs.',
        },
      ],
      [
        {
          actions: ['remove'],
          text: 'For removal, use the name from SKILL.md. With --host, Atlas removes only copies that no remaining host reads.',
        },
      ],
    ],
    examples: [
      'atlas skill add react@1.0.0 --host codex --host claude',
      'atlas skill list',
      'atlas skill update remote-data-ownership --dry-run',
      'atlas skill remove remote-data-ownership --dry-run',
    ],
  },
  {
    name: 'pack',
    description: 'Validate a local pack catalog',
    forms: [
      {
        label: 'pack validate [<dir>]',
        action: 'validate',
        operands: [0, 1],
        options: [['--json', 'Print the validation report as JSON']],
      },
    ],
    notes: ['The catalog directory defaults to the current directory.'],
    examples: ['atlas pack validate', 'atlas pack validate ./packs --json'],
  },
  {
    name: 'packs',
    description: 'List available packs and mark selected ones',
    forms: [
      {
        label: 'packs',
        operands: 0,
        options: [
          [
            '--path <scope>',
            'Show selections for an existing project directory',
          ],
          ['--json', 'Print the catalog as JSON'],
          ['--offline', 'List GitHub packs from verified cached pins'],
        ],
      },
    ],
    examples: [
      'atlas packs',
      'atlas packs --path apps/web',
      'atlas packs --offline --json',
    ],
  },
  {
    name: 'rules',
    description: 'Review guidance and manage rules',
    forms: [
      {
        label: 'rules',
        operands: 0,
        options: [
          ['--path <scope>', 'Show rules for a configured project scope'],
          ['--json', 'Print rules and budgets as JSON'],
          [
            '-i, --interactive',
            'Choose enabled pack sections and sync guidance',
          ],
        ],
      },
      {
        label: 'rules disable <pack> <heading>',
        action: 'disable',
        operands: 2,
        description: 'Disable a pack section and sync guidance',
        options: toggleOptions,
      },
      {
        label: 'rules enable <pack> <heading>',
        action: 'enable',
        operands: 2,
        description: 'Enable a pack section and sync guidance',
        options: toggleOptions,
      },
      {
        label: 'rules proposals',
        action: 'proposals',
        operands: 0,
        description: 'List pending rule proposals',
        options: [['--json', 'Print proposal details and full diffs as JSON']],
      },
      {
        label: 'rules approve <id>',
        action: 'approve',
        operands: 1,
        description: 'Apply a rule proposal and sync guidance',
        options: [
          ['--dry-run', 'Show the diff and check the base without writing'],
          ['--json', 'Print the result and full diff as JSON'],
        ],
      },
      {
        label: 'rules decline <id>',
        action: 'decline',
        operands: 1,
        description: 'Discard a pending rule proposal',
        options: [['--json', 'Print the result as JSON']],
      },
    ],
    examples: [
      'atlas rules',
      'atlas rules --path apps/web',
      'atlas rules --scope user --json',
      'atlas rules -i',
      'atlas rules disable core "Spacing within functions"',
      'atlas rules enable core "Spacing within functions"',
      'atlas rules proposals --scope user',
      'atlas rules approve <id> --dry-run',
      'atlas rules decline <id>',
    ],
  },
  {
    name: 'hosts',
    description: 'List host detection, instruction paths and skill directories',
    forms: [
      {
        label: 'hosts',
        operands: 0,
        options: [['--json', 'Print host details as JSON']],
      },
    ],
    examples: ['atlas hosts', 'atlas hosts --json'],
  },
  {
    name: 'completion',
    description: 'Print a shell completion script',
    forms: [{ label: 'completion <shell>', operands: 1 }],
    notes: [
      'Use bash, zsh, fish or powershell for <shell>. Atlas does not edit startup files.',
      'Add the line for your shell to its startup file. Open a new shell to load it.',
      [
        `Bash (~/.bashrc)                   ${shellSetup.bash}`,
        `Zsh (~/.zshrc)                     ${shellSetup.zsh}`,
        `Fish (~/.config/fish/config.fish)  ${shellSetup.fish}`,
        `PowerShell ($PROFILE)              ${shellSetup.powershell}`,
      ].join('\n'),
    ],
    examples: ['atlas completion zsh'],
  },
] as const satisfies readonly CommandDefinition[]

export type Command = (typeof commands)[number]

export function commandProfileOptions(command?: Command): readonly HelpRow[] {
  return command?.name === 'scope' ||
    command?.name === 'completion' ||
    command?.name === 'pack' ||
    command?.name === 'mcp'
    ? []
    : profileOptions
}

export function commandUsage(
  command: Command,
  label?: string,
  interactive = label === undefined,
): string {
  const forms: readonly CommandForm[] = command.forms
  const profile = commandProfileOptions(command)

  return forms
    .filter((form) => label === undefined || form.label === label)
    .map(({ label: formLabel, options = [], trailing }) =>
      [
        formLabel,
        ...[...profile, ...options]
          .filter(
            ([option]) =>
              interactive ||
              label !== 'rules' ||
              option !== '-i, --interactive',
          )
          .map(([option]) => `[${option.replace(', ', '|')}]`),
        ...(trailing === undefined ? [] : [trailing]),
      ].join(' '),
    )
    .join(' | atlas ')
}
