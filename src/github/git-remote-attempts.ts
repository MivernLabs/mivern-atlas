import { type CommandResult } from '../git/index.ts'
import { GitAccessFailed } from './access-errors.ts'
import { checkGithubInterrupt } from './cancellation.ts'
import { privateCredentials } from './credentials.ts'
import { type GithubGitCommand, type GitProtocol } from './git-command.ts'
import { acceptsGitRemote } from './git-remote.ts'
import { type Target } from './source.ts'

export type GitRemote = (label: string, protocol: GitProtocol) => string

export async function tryRemotes<T>(options: {
  target: Target
  cwd: string
  context: string
  command: GithubGitCommand
  remote: GitRemote
  httpsFailures: Map<string, string>
  read: (
    url: string,
    protocol: GitProtocol,
  ) => Promise<
    { kind: 'ok'; value: T } | Exclude<CommandResult, { kind: 'ok' }>
  >
}): Promise<T> {
  const { target, cwd, context, command, remote, httpsFailures, read } = options
  const previousHttpsFailure = httpsFailures.get(target.label)
  const failures = previousHttpsFailure ? [previousHttpsFailure] : []

  const protocols: GitProtocol[] = previousHttpsFailure
    ? ['ssh']
    : ['https', 'ssh']

  const recordFailure = (
    protocol: GitProtocol,
    reason: Parameters<typeof gitFailure>[1],
  ) => {
    const failure = gitFailure(protocol, reason)
    failures.push(failure)

    if (protocol === 'https') httpsFailures.set(target.label, failure)
  }

  for (const protocol of protocols) {
    checkGithubInterrupt()
    const url = remote(target.label, protocol)

    const effective = await command({
      cwd,
      protocol,
      args: ['ls-remote', '--get-url', '--', url],
    })

    if (effective.kind !== 'ok') {
      recordFailure(protocol, effective.kind)

      if (effective.kind === 'missing') {
        if (protocol === 'https') failures.push(gitFailure('ssh', 'missing'))

        break
      }

      continue
    }

    if (
      !acceptsGitRemote(
        url,
        effective.stdout.toString().trim(),
        target.label,
        protocol,
      )
    ) {
      recordFailure(protocol, 'rewritten')
      continue
    }

    const result = await read(url, protocol)

    if (result.kind === 'ok') return result.value

    recordFailure(protocol, result.kind)
  }

  throw unavailable(context, failures)
}

export function gitFailure(
  protocol: GitProtocol,
  reason: 'missing' | 'failed' | 'timeout' | 'rewritten',
): string {
  const source = `Git over ${protocol === 'https' ? 'HTTPS' : 'SSH'}`

  if (reason === 'missing')
    return `${source} unavailable because Git is missing`
  if (reason === 'rewritten')
    return `${source} skipped because Git rewrote the URL`

  return reason === 'timeout' ? `${source} timed out` : `${source} failed`
}

export function unavailable(
  context: string,
  failures: string[],
): GitAccessFailed {
  return new GitAccessFailed(
    `Could not ${context}. ${failures.join('; ')}. ${privateCredentials}`,
  )
}
