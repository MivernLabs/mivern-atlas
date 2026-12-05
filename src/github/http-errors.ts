import { privateCredentials } from './credentials.ts'
import { GithubRateLimitError } from './rate-limit.ts'
import { type Target, type Token } from './source.ts'

function tokenLocation(token: Token): string {
  return token.name === 'gh login'
    ? 'from the gh login for github.com'
    : `in ${token.name}`
}

export function privateHint(target: Target): string {
  return target.token
    ? ` Check that the token ${tokenLocation(target.token)} can read ${target.label}.`
    : ` ${privateCredentials}`
}

export function statusError(
  response: Response,
  context: string,
  token: Token | undefined,
  archiveDownload: boolean,
) {
  const { status, headers } = response

  if (archiveDownload && (status === 401 || status === 403))
    return `Could not ${context}. GitHub denied the archive download (HTTP ${status}).${token ? ` Atlas requested the archive with the token ${tokenLocation(token)}.` : ''} Rerun your command.`

  if (status === 401) {
    return token
      ? `Could not ${context}. GitHub rejected the token ${tokenLocation(token)}. ${token.name === 'gh login' ? 'Refresh the gh login or sign out and retry.' : 'Refresh it, or unset it for public repositories.'}`
      : `Could not ${context}. GitHub requires authentication. ${privateCredentials}`
  }

  if (
    (status === 403 || status === 429) &&
    (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'))
  ) {
    const reset = Number(headers.get('x-ratelimit-reset'))

    const when =
      Number.isSafeInteger(reset) && reset > 0 && reset <= 8_640_000_000_000
        ? `It resets at ${new Date(reset * 1000).toISOString()}.`
        : undefined

    const advice = token
      ? 'Wait and try again.'
      : 'Set GH_TOKEN or GITHUB_TOKEN or sign in with gh for a higher limit. You can also wait and try again.'

    return new GithubRateLimitError(context, when, advice)
  }

  if (status === 403) {
    return `Could not ${context}. GitHub denied access (HTTP 403).${token ? ` Check that the token ${tokenLocation(token)} has read access.` : ` ${privateCredentials}`}`
  }

  if (status >= 500)
    return `Could not ${context}. GitHub returned HTTP ${status}. Try again later.`

  return `Could not ${context}. GitHub returned unexpected HTTP ${status}.`
}

/** An actionable failure raised inside the request loop, distinct from fetch and stream errors. */
export class TransportError extends Error {}
