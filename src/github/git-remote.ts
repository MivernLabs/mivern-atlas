import { type GitProtocol } from './git-command.ts'

export function acceptsGitRemote(
  requested: string,
  effective: string,
  label: string,
  protocol: GitProtocol,
): boolean {
  if (requested === effective) return true

  try {
    const scp = /^git@([^:/]+):(.+)$/.exec(effective)
    const url = new URL(scp ? `ssh://git@${scp[1]}/${scp[2]}` : effective)

    if (url.password || url.search || url.hash) return false

    const hostname = url.hostname.toLowerCase()

    const path = url.pathname
      .replace(/\/$/, '')
      .replace(/\.git$/, '')
      .slice(1)

    if (path.toLowerCase() !== label.toLowerCase()) return false
    if (protocol === 'https')
      return (
        url.protocol === 'https:' &&
        hostname === 'github.com' &&
        !url.port &&
        !url.username
      )

    const host =
      (hostname === 'github.com' && (!url.port || url.port === '22')) ||
      (hostname === 'ssh.github.com' && url.port === '443')

    return url.protocol === 'ssh:' && url.username === 'git' && host
  } catch {
    return false
  }
}
