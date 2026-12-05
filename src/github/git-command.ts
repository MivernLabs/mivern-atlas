import { realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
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

    const command =
      sshCommand ??
      (configured?.kind === 'ok'
        ? configured.stdout.toString().trim()
        : executable)

    env.GIT_SSH_COMMAND =
      command + ' -oBatchMode=yes -oStrictHostKeyChecking=yes'
  }

  const result = await run(args)
  checkGithubInterrupt()

  return result
}
