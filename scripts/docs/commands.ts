import { commands, commandHelp } from '../../src/cli/index.ts'
import { fence, navigation, page, pageLink } from './markdown.ts'

export function commandPages(): Record<string, string> {
  const files: Record<string, string> = {}
  const links: string[] = []

  for (const command of commands) {
    const title = `atlas ${command.name}`

    links.push(
      `- ${pageLink(title, `reference/cli/${command.name}`)}. ${command.description}.`,
    )

    files[`reference/cli/${command.name}.md`] = page(
      title,
      `${command.description}.`,
      fence(commandHelp(command), 'text'),
    )
  }

  files['reference/cli/index.md'] = page(
    'CLI commands',
    'Look up Atlas commands and their options.',
    [
      'Run project commands from the project root. Use `atlas --help` to list commands, `atlas <command> --help` for command help and `atlas --version` to print the version. The short forms are `-h` and `-v`.',
      links.join('\n'),
      `See ${pageLink('exit codes and output', 'reference/exit-codes')} for scripting details.`,
    ].join('\n\n'),
  )

  files['reference/cli/meta.json'] = navigation('CLI commands', [
    'index',
    ...commands.map(({ name }) => name),
  ])

  return files
}
