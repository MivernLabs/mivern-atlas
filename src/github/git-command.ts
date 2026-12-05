import { runGitCommand, type CommandResult } from '../git/index.ts'
import { checkGithubInterrupt, githubSignal } from './cancellation.ts'
import { maxArchiveBytes } from './limits.ts'

export type GitProtocol = 'https' | 'ssh'

export async function runGithubGit(
  cwd: string,
  protocol: GitProtocol,
  args: string[],
  maxBuffer = maxArchiveBytes,
  url?: string,
): Promise<CommandResult> {
  const env = { ...process.env }

  // Keep user Git configuration and the SSH agent, independent of the caller's checkout.
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('GIT_') &&
      ![
        'GIT_CONFIG_GLOBAL',
        'GIT_CONFIG_SYSTEM',
        'GIT_CONFIG_NOSYSTEM',
        'GIT_SSL_CAINFO',
      ].includes(key)
    )
      delete env[key]
  }

  Object.assign(env, {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GIT_SSH_COMMAND: 'ssh -oBatchMode=yes -oStrictHostKeyChecking=yes',
    GIT_ALLOW_PROTOCOL: url?.startsWith('file://') ? 'file' : protocol,
    GIT_NO_REPLACE_OBJECTS: '1',
  })

  const result = await runGitCommand({
    name: 'git',
    cwd,
    args: [
      '-c',
      'core.askPass=',
      '-c',
      'credential.interactive=false',
      '-c',
      'http.followRedirects=false',
      ...args,
    ],
    env,
    signal: githubSignal(AbortSignal.timeout(20_000)),
    maxBuffer,
  })

  checkGithubInterrupt()

  return result
}
