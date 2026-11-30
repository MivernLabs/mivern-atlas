import { completionCallback } from './template.ts'

export function bashScript(generated: string): string {
  // The pinned template needs bash-completion and evaluates flattened words.
  // Bash provides the tokens itself. Join fragments that Readline splits on
  // @ or =, then return just the part Readline will replace.
  const declaration = generated.indexOf('__atlas_complete() {')
  const start = generated.indexOf('    local cur prev words cword')
  const end = generated.indexOf('\n}', start)

  if (declaration === -1 || start === -1 || end === -1)
    throw new Error('Unexpected Bash completion template.')

  return generated.slice(declaration, start).concat(
    `    local i word out value suffix="" flag="" quoted="" line="\${COMP_LINE:0:COMP_POINT}"
    local -a words
    words=()
    COMPREPLY=()
    line="\${line#*"\${COMP_WORDS[0]}"}"
    for ((i=1; i<=COMP_CWORD; i++)); do
        word="\${COMP_WORDS[i]}"
        line="\${line#*"$word"}"
        case "$word" in
            @|=|:)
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
            \\"*|\\'*)
                if (( i == COMP_CWORD )) && type compopt >/dev/null 2>&1; then
                    quoted=1
                    word="\${word:1}"
                fi ;;
            *) word="\${word//\\\\ / }" ;;
        esac
        words+=("$word")
    done
    local last="\${words[\${#words[@]}-1]}"
    case "\${2-}" in
        @*) suffix="\${words[\${#words[@]}-1]%%@*}" ;;
        --*=*) flag="\${2%%=*}=" ;;
        *) if [[ "$last" == *:"\${2-}" && "$last" != "\${2-}" ]]; then suffix="\${last%:"\${2-}"}:"; fi ;;
    esac
    out=$(atlas ${completionCallback} -- "\${words[@]}" 2>/dev/null)
    while IFS= read -r value; do
        [[ "$value" == *$'\\t'* ]] || continue
        value="\${value%%$'\\t'*}"
        value="$flag\${value#"$suffix"}"
        if [[ -n "$quoted" ]]; then
            compopt -o filenames
        else
            printf -v value '%q' "$value"
        fi
        COMPREPLY+=("$value")
    done <<< "$out"
    if [[ "$out" == *$'\\n:6' ]] && type compopt >/dev/null 2>&1; then
        compopt -o nospace
    fi`,
    generated.slice(end),
  )
}
