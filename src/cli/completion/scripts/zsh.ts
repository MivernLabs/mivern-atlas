import {
  completionCallback,
  replaceTemplate,
  spliceTemplate,
} from './template.ts'

export function zshScript(generated: string): string {
  const transport = spliceTemplate(
    generated,
    '    # Prepare the command to obtain completions',
    '    __atlas_debug "completion output:',
    `    local -a atlas_args=("\${(@Q)words[2,-1]}")
    if [[ "\${atlas_args[-1]}" == \\"* || "\${atlas_args[-1]}" == \\'* ]]; then
        atlas_args[-1]="\${atlas_args[-1][2,-1]}"
    fi
    out=$(atlas ${completionCallback} -- "\${atlas_args[@]}" 2>/dev/null)
    [[ -n "$out" ]] || return 0
    local atlas_separator=/
    PREFIX="\${PREFIX//\\\\/$atlas_separator}"
`,
  )

  const patches = [
    ['words=( "${=words[1,CURRENT]}" )', 'words=( "${(@)words[1,CURRENT]}" )'],
    ['local -a completions', 'local -a completions flagPrefix noSpace'],
    [
      'local lastParam lastChar flagPrefix requestComp out directive comp lastComp noSpace keepOrder',
      'local lastParam lastChar out directive comp lastComp keepOrder',
    ],
    ["=~ '-.*='", "=~ '^--[^=]+='"],
    ['flagPrefix="-P ${BASH_REMATCH}"', 'flagPrefix=(-P "$BASH_REMATCH")'],
    ['noSpace="-S \'\'"', 'noSpace=(-S "")'],
    ['comp=${comp//:/\\:}', 'comp=${comp//:/\\\\:}'],
    [
      'eval _describe $keepOrder "completions" completions -Q ${flagPrefix} ${noSpace}',
      '_describe $keepOrder "completions" completions "${flagPrefix[@]}" "${noSpace[@]}"',
    ],
  ] as const

  return patches.reduce(
    (template, [original, replacement]) =>
      replaceTemplate(template, original, replacement),
    transport,
  )
}
