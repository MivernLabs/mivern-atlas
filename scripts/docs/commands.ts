import { readFileSync } from 'node:fs'
import { commands, commandUsage } from '../../src/cli/index.ts'
import { fence, navigation, page, pageLink } from './markdown.ts'

export function commandPages(): Record<string, string> {
  const files: Record<string, string> = {}
  const links: string[] = []

  for (const command of commands) {
    const title = `atlas ${command.name}`

    links.push(
      `- ${pageLink(title, `reference/cli/${command.name}`)}. ${command.description}.`,
    )

    // A command with several forms lists each on its own line.
    const synopsis = `Usage  atlas ${commandUsage(command).replaceAll(' | atlas ', '\n       atlas ')}`

    const details = readFileSync(
      new URL(`./cli/${command.name}.md`, import.meta.url),
      'utf8',
    )
      .replaceAll('\r\n', '\n')
      .trimEnd()

    files[`reference/cli/${command.name}.md`] = page(
      title,
      `${command.description}.`,
      [
        fence(synopsis, 'text'),
        details,
        `See ${pageLink('exit codes and output', 'reference/exit-codes')} for parser errors and output formats.`,
      ].join('\n\n'),
    )
  }

  files['reference/cli/index.md'] = page(
    'CLI commands',
    'Look up Atlas commands and their options.',
    [
      'Run project commands from the project root. Use `atlas --help` to list commands, `atlas <command> --help` for command help and `atlas <command> <action> --help` to see one action. Atlas shows usage, options, notes and examples for the command or action you choose. Use `atlas --version` to print the version. The short forms for help and version are `-h` and `-v`. Use the identical `mivern-atlas` command if a different `atlas` is on your PATH.',
      'Use `--no-input` to prevent prompts in any command, even in a terminal.',
      'Use `--no-color` to turn off color or `--color` to force it, including in a pipe. The last color flag wins and overrides `NO_COLOR` and `FORCE_COLOR`. Without either flag, a nonempty `NO_COLOR` takes precedence over `FORCE_COLOR`.',
      'Atlas shows its banner on Unicode-capable terminals even without color. Bare `atlas` shows the art above help. The first `atlas init` that creates `atlas.json` shows the art on stderr. On a terminal, `atlas --version` prints the banner and version line on stdout. In a pipe it prints the bare version. Use `atlas --version --json` to print a JSON object with a `version` string.',
      'When GitHub work takes longer than 200 ms, Atlas shows a progress spinner on stderr if stderr is a terminal. Atlas clears the line on success, failure or Ctrl+C. On macOS and Linux, SIGTERM clears it too. After SIGHUP, Atlas writes nothing more to the terminal, because the terminal has usually closed. If it is still open, run `tput cnorm` to show the cursor again. Set `CI` or use `TERM=dumb` to turn off the spinner. Atlas also skips the spinner in preview modes and with `--offline` or `--json`.',
      'Atlas writes usage errors to stderr and exits with code 2. It shows what went wrong and how to fix it.',
      'For a typo, Atlas can suggest a command, option, pack, source alias, host ID or scope.',
      'When a command fails, read the error and any next steps on stderr. If the last line has a code in square brackets, include it when reporting the error. See the [troubleshooting guide](https://docs.mivern.ai/atlas/troubleshooting) for common failures.',
      '## Interactive pickers',
      'Run `atlas update -i` to choose which pins to update. Run `atlas add` without pack names to browse the catalog. Run `atlas rules -i` to choose enabled pack sections. Pickers need a terminal. `--no-input`, `--json`, `CI=true` and `TERM=dumb` turn them off.',
      'Use the arrow keys, `j` or `k` to move. Space toggles a row. The `a` key toggles all available choices in add and update, or those in the current pack in the rules picker. The `i` key inverts the selection. Press Enter to apply the selection. Esc or Ctrl+C in the picker cancels without writing. After you press Enter, Atlas finishes the write. Atlas exits with code 130 when you cancel.',
      '## Commands',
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
