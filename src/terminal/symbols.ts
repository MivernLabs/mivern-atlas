// Detection from @clack/prompts 1.9.0, based on is-unicode-supported.
export function isUnicodeSupported(
  platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform !== 'win32') return env.TERM !== 'linux'

  return (
    Boolean(env.CI) ||
    Boolean(env.WT_SESSION) ||
    Boolean(env.TERMINUS_SUBLIME) ||
    env.ConEmuTask === '{cmd::Cmder}' ||
    env.TERM_PROGRAM === 'Terminus-Sublime' ||
    env.TERM_PROGRAM === 'vscode' ||
    env.TERM === 'xterm-256color' ||
    env.TERM === 'alacritty' ||
    env.TERMINAL_EMULATOR === 'JetBrains-JediTerm'
  )
}

const unicode = {
  ok: '✓',
  fail: '✗',
  warn: '!',
  info: '·',
  next: '→',
  cursor: '›',
  checked: '◉',
  unchecked: '◯',
  spinner: [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'],
} as const

type Symbols = {
  readonly [Key in keyof typeof unicode]: Key extends 'spinner'
    ? readonly string[]
    : string
}

const fallback: Symbols = {
  ok: '√',
  fail: '×',
  warn: '!',
  info: '-',
  next: '->',
  cursor: '>',
  checked: '(*)',
  unchecked: '( )',
  spinner: ['-', '\\', '|', '/'],
}

export function terminalSymbols(
  supportsUnicode = isUnicodeSupported(),
): Symbols {
  return supportsUnicode ? unicode : fallback
}
