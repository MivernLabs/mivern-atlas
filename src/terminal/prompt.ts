type PromptFlags = { json?: boolean; noInput?: boolean }

type PromptTerminal = {
  stdin: { isTTY?: boolean | undefined }
  stdout: { isTTY?: boolean | undefined }
  stderr: { isTTY?: boolean | undefined }
  env: NodeJS.ProcessEnv
}

export function canPrompt(
  flags: PromptFlags,
  { stdin, stdout, stderr, env }: PromptTerminal = process,
): boolean {
  const ci = env.CI !== undefined && !['', '0', 'false'].includes(env.CI)

  return Boolean(
    stdin.isTTY &&
    stdout.isTTY &&
    stderr.isTTY &&
    !flags.json &&
    !flags.noInput &&
    !ci &&
    env.TERM !== 'dumb',
  )
}
