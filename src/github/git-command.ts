import { realpath } from 'node:fs/promises'
import { dirname, win32 } from 'node:path'
import { runTool, toolEnvironment, type CommandResult } from '../git/index.ts'
import { checkGithubInterrupt, githubSignal } from './cancellation.ts'
import { maxArchiveBytes } from './limits.ts'

export type GitProtocol = 'https' | 'ssh'
export type GithubGitCommand = (options: {
  cwd: string
  protocol: GitProtocol
  args: string[]
  maxBuffer?: number
  projectRoot?: string
  allowedProtocol?: string
}) => Promise<CommandResult>

export const runGithubGit: GithubGitCommand = async ({
  cwd,
  protocol,
  args,
  maxBuffer = maxArchiveBytes,
  projectRoot,
  allowedProtocol = protocol,
}) => {
  const env = toolEnvironment()
  const sshCommand = env.GIT_SSH_COMMAND
  const sshExecutable = env.GIT_SSH

  // Keep user Git configuration and the SSH agent, independent of the caller's checkout.
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('GIT_') &&
      ![
        'GIT_CONFIG_GLOBAL',
        'GIT_CONFIG_SYSTEM',
        'GIT_CONFIG_NOSYSTEM',
        'GIT_SSL_CAINFO',
        'GIT_SSH_VARIANT',
      ].includes(key)
    )
      delete env[key]
  }

  Object.assign(env, {
    GIT_CEILING_DIRECTORIES: dirname(await realpath(cwd)),
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GIT_ALLOW_PROTOCOL: allowedProtocol,
    GIT_NO_REPLACE_OBJECTS: '1',
  })

  const signal = githubSignal(AbortSignal.timeout(20_000))

  const run = (gitArgs: string[]) =>
    runTool({
      name: 'git',
      cwd,
      projectRoot,
      env,
      signal,
      maxBuffer,
      args: [
        '-c',
        'core.askPass=',
        '-c',
        'credential.interactive=false',
        '-c',
        'http.followRedirects=false',
        ...gitArgs,
      ],
    })

  if (
    protocol === 'ssh' &&
    allowedProtocol === 'ssh' &&
    !(args[0] === 'ls-remote' && args[1] === '--get-url')
  ) {
    const configured =
      sshCommand === undefined
        ? await run(['config', '--get', 'core.sshCommand'])
        : undefined

    const executable = sshExecutable
      ? "'" + sshExecutable.replaceAll("'", "'\\''") + "'"
      : 'ssh'

    const shellCommand =
      sshCommand ??
      (configured?.kind === 'ok'
        ? configured.stdout.toString().trim()
        : undefined)

    const command = shellCommand ?? executable

    const configuredVariant =
      env.GIT_SSH_VARIANT === undefined
        ? await run(['config', '--get', 'ssh.variant'])
        : undefined

    const variant =
      env.GIT_SSH_VARIANT ??
      (configuredVariant?.kind === 'ok'
        ? configuredVariant.stdout.toString().trim()
        : undefined)

    env.GIT_SSH_COMMAND =
      command + sshBatchOptions(variant, shellCommand, sshExecutable)
  }

  const result = await run(args)
  checkGithubInterrupt()

  return result
}

function sshBatchOptions(
  variant: string | undefined,
  command: string | undefined,
  executable: string | undefined,
): string {
  const word = command?.trimStart().match(/^(?:"([^"]+)"|'([^']+)'|(\S+))/)

  const program =
    command === undefined
      ? (executable ?? 'ssh')
      : (word?.[1] ?? word?.[2] ?? word?.[3] ?? '')

  const basename = win32
    .basename(program)
    .toLowerCase()
    .replace(/\.exe$/, '')

  const kind = variant === undefined || variant === 'auto' ? basename : variant

  // Git treats the `putty` variant as an alias for `plink`.
  return kind === 'plink' || kind === 'putty' || kind === 'tortoiseplink'
    ? ' -batch'
    : ' -oBatchMode=yes -oStrictHostKeyChecking=yes'
}
