import {
  completionCallback,
  spliceTemplate,
  templateAnchor,
} from './template.ts'

export function bashScript(generated: string): string {
  // The pinned template needs bash-completion and evaluates flattened words.
  // Bash provides the tokens itself. Join fragments that Readline splits on
  // @ or =, then return just the part Readline will replace.
  const declaration = templateAnchor(generated, '__atlas_complete() {')

  const adapted = spliceTemplate(
    generated,
    '    local cur prev words cword',
    '\n}\n\n# Register completion function',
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
    local current="\${2-}"
    case "$current" in
        @*) suffix="\${last%%@*}" ;;
        --*=*) flag="\${current%%=*}=" ;;
        *)
            [[ "$last" == --*=* ]] && last="\${last#*=}"
            case "$last" in
                *[=:]"$current") suffix="\${last%"$current"}" ;;
            esac ;;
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
  )

  return adapted.slice(declaration)
}
