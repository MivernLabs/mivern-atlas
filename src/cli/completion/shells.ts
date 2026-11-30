export const shellSetup = {
  bash: 'eval "$(atlas completion bash)"',
  zsh: 'autoload -Uz compinit && compinit && source <(atlas completion zsh)',
  fish: 'atlas completion fish | source',
  powershell: 'atlas completion powershell | Out-String | Invoke-Expression',
} as const

export type Shell = keyof typeof shellSetup

export function isShell(value: string): value is Shell {
  return Object.hasOwn(shellSetup, value)
}
