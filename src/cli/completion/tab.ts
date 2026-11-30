import {
  Option,
  RootCommand,
  ShellCompDirective,
  script,
  type Complete,
} from '@bomb.sh/tab'
import { portablePath } from '../../files/index.ts'
import {
  commands,
  commandProfileOptions,
  commonOptions,
} from '../command-table.ts'
import { parseOptions } from '../options.ts'
import { valueCandidates, type ValueCandidates } from './values.ts'
import { shellSetup, type Shell } from './shells.ts'

export const completionCallback = 'complete'

function captureTabOutput(run: () => void): string {
  const lines: string[] = []
  const log = console.log

  console.log = (line: string) => lines.push(line)

  try {
    run()
  } finally {
    console.log = log
  }

  return lines.length === 0 ? '' : lines.join('\n') + '\n'
}

export function completionScript(shell: Shell): string {
  const generated = captureTabOutput(() => script(shell, 'atlas', 'atlas'))

  if (shell === 'bash') return bashScript(generated)
  if (shell === 'zsh') return zshScript(generated)

  if (shell === 'powershell') return powershellScript(generated)

  return generated
}

export function complete(args: string[]): void {
  const current = args.pop() ?? ''
  const candidates = valueCandidates(args, current)
  const root = new RootCommand()
  root.optionLookupMode = 'parent-first'

  for (const [label, description] of commonOptions) {
    addOption(root, label, description, candidates)
  }

  for (const command of commands) {
    const parent = root.command(command.name, command.description)

    for (const [label, description] of commandProfileOptions(command)) {
      addOption(parent, label, description, candidates)
    }

    for (const form of command.forms) {
      const subcommand = form.label.split(' ')[1]

      const child =
        subcommand && /^[a-z-]+$/.test(subcommand)
          ? root.command(
              `${command.name} ${subcommand}`,
              'description' in form ? form.description : command.description,
            )
          : parent

      if ('options' in form) {
        for (const [label, description] of form.options) {
          addOption(child, label, description, candidates)
        }
      }

      const positional = child.value === 'scope remove' ? 'paths' : child.value
      const variadic = form.label.endsWith('...]')

      if (
        positional === 'add' ||
        positional === 'remove' ||
        positional === 'update' ||
        positional === 'skill add' ||
        positional === 'paths'
      ) {
        child.argument('value', offerValues(candidates, positional), variadic)
      }

      if (command.name === 'completion') {
        child.argument('shell', (offer) => {
          for (const shell of Object.keys(shellSetup)) offer(shell, '')
        })
      }
    }
  }

  // Tab scans options and their values as separate words before the cursor.
  const words = args.flatMap((word) =>
    word.startsWith('--') && word.includes('=')
      ? [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)]
      : [word],
  )

  const prefix =
    current.startsWith('--path=') ||
    args.at(-1) === '--path' ||
    (words.includes('scope') && words.includes('remove'))
      ? portablePath(current)
      : current

  const result = captureTabOutput(() => root.parse([...words, prefix]))
  const lines = result.trimEnd().split('\n')

  if (lines.length === 2 && lines[0]?.split('\t')[0]?.endsWith('/')) {
    const { ShellCompDirectiveNoFileComp, ShellCompDirectiveNoSpace } =
      ShellCompDirective

    process.stdout.write(
      `${lines[0]}\n:${ShellCompDirectiveNoFileComp | ShellCompDirectiveNoSpace}\n`,
    )

    return
  }

  process.stdout.write(result)
}

function offerValues(
  candidates: ValueCandidates,
  kind: Parameters<ValueCandidates>[0],
): (offer: Complete) => void {
  return (offer) => {
    for (const { value, description } of candidates(kind)) {
      offer(value, [...(description ?? '')].slice(0, 120).join(''))
    }
  }
}

function addOption(
  command: Option['command'],
  label: string,
  description: string,
  candidates: ValueCandidates,
): void {
  const flags = label.split(' <', 1)[0]!
  const [short, long = short] = flags.split(', ')
  const name = long!.slice(2)
  const alias = short === long ? undefined : short?.slice(1)
  const option = parseOptions[name as keyof typeof parseOptions]
  const kind = name === 'path' && label.endsWith('<scope>') ? 'paths' : name

  const handler =
    kind === 'host' || kind === 'scope' || kind === 'paths'
      ? offerValues(candidates, kind)
      : undefined

  command.options.set(
    name,
    new Option(
      command,
      name,
      description,
      handler,
      alias,
      option.type === 'boolean',
    ),
  )
}

function bashScript(generated: string): string {
  // The pinned template needs bash-completion and evaluates flattened words.
  // Bash provides the tokens itself. Join fragments that Readline splits on
  // @ or =, then return just the part Readline will replace.
  const declaration = generated.indexOf('__atlas_complete() {')
  const start = generated.indexOf('    local cur prev words cword')
  const end = generated.indexOf('\n}', start)

  if (declaration === -1 || start === -1 || end === -1)
    throw new Error('Unexpected Bash completion template.')

  return generated.slice(declaration, start).concat(
    `    local i word out value suffix="" flag="" line="\${COMP_LINE:0:COMP_POINT}"
    local -a words
    words=()
    COMPREPLY=()
    line="\${line#*"\${COMP_WORDS[0]}"}"
    for ((i=1; i<=COMP_CWORD; i++)); do
        word="\${COMP_WORDS[i]}"
        line="\${line#*"$word"}"
        case "$word" in
            @|=)
                if (( \${#words[@]} > 0 )); then
                    words[$((\${#words[@]}-1))]+="$word"
                    if [[ -n "$line" && "$line" != [[:space:]]* ]]; then
                        ((i++))
                        words[$((\${#words[@]}-1))]+="\${COMP_WORDS[i]}"
                        line="\${line#*"\${COMP_WORDS[i]}"}"
                    fi
                    if (( i == COMP_CWORD )); then
                        suffix="\${words[\${#words[@]}-1]}"
                        suffix="\${suffix%"$word"*}$word"
                    fi
                    continue
                fi
                ;;
        esac
        case "$word" in
            --*=\\"*\\"|--*=\\'*\\')
                value="\${word#*=}"
                word="\${word%%=*}=\${value:1:\${#value}-2}" ;;
            \\"*\\"|\\'*\\') word="\${word:1:\${#word}-2}" ;;
            *) word="\${word//\\\\ / }" ;;
        esac
        words+=("$word")
    done
    case "$2" in
        @*) suffix="\${words[\${#words[@]}-1]%%@*}" ;;
        --*=*) flag="\${2%%=*}=" ;;
    esac
    out=$(atlas complete -- "\${words[@]}" 2>/dev/null)
    while IFS= read -r value; do
        [[ "$value" == *$'\\t'* ]] || continue
        value="\${value%%$'\\t'*}"
        printf -v value '%q' "$flag\${value#"$suffix"}"
        COMPREPLY+=("$value")
    done <<< "$out"
    if [[ "$out" == *$'\\n:6' ]] && type compopt >/dev/null 2>&1; then
        compopt -o nospace
    fi`,
    generated.slice(end),
  )
}

function zshScript(generated: string): string {
  // Preserve quoted scope paths and hand arguments to Atlas as separate words.
  const start = generated.indexOf(
    '    # Prepare the command to obtain completions',
  )

  const end = generated.indexOf('    __atlas_debug "completion output:', start)

  if (start === -1 || end === -1)
    throw new Error('Unexpected Zsh completion template.')

  return (
    generated.slice(0, start) +
    '    out=$(atlas complete -- "${(@Q)words[2,-1]}" 2>/dev/null)\n' +
    '    [[ -n "$out" ]] || return 0\n' +
    generated.slice(end)
  )
    .replace(
      'words=( "${=words[1,CURRENT]}" )',
      'words=( "${(@)words[1,CURRENT]}" )',
    )
    .replace('local -a completions', 'local -a completions flagPrefix noSpace')
    .replace(
      'local lastParam lastChar flagPrefix requestComp out directive comp lastComp noSpace keepOrder',
      'local lastParam lastChar out directive comp lastComp keepOrder',
    )
    .replace(
      'flagPrefix="-P ${BASH_REMATCH}"',
      'flagPrefix=(-P "$BASH_REMATCH")',
    )
    .replace('noSpace="-S \'\'"', 'noSpace=(-S "")')
    .replace(
      'eval _describe $keepOrder "completions" completions -Q ${flagPrefix} ${noSpace}',
      '_describe $keepOrder "completions" completions "${flagPrefix[@]}" "${noSpace[@]}"',
    )
}

function powershellScript(generated: string): string {
  // A command's AST preserves the boundaries of quoted paths and their values.
  const start = generated.indexOf(
    '    # Prepare the command to request completions',
  )

  const end = generated.indexOf('    __atlas_debug "QuotedArgs:', start)

  if (start === -1 || end === -1)
    throw new Error('Unexpected PowerShell completion template.')

  return (
    generated.slice(0, start) +
    `    $Arguments = @(foreach ($element in ($CommandAst.CommandElements | Select-Object -Skip 1)) {
        $start = $element.Extent.StartOffset
        if ($start -ge $CursorPosition) { break }
        if ($element.Extent.EndOffset -gt $CursorPosition) {
            $element.Extent.Text.Substring(0, $CursorPosition - $start).TrimStart("'", '"')
        } elseif ($element -is [System.Management.Automation.Language.StringConstantExpressionAst]) {
            $element.Value
        } else {
            $element.Extent.Text
        }
    })
    $QuotedArgs = ($Arguments | ForEach-Object { "'" + ($_ -replace "'", "''") + "'" }) -join ' '
` +
    generated.slice(end)
  )
    .replace('$Arguments.Split(" ")[-1]', '$Arguments[-1]')
    .replace(
      '    # get directive from last line',
      '    if (!$Out) { ""; return }\n\n    # get directive from last line',
    )
}
