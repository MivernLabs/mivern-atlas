import { gunzipSync } from 'node:zlib'
import { GithubRateLimitError } from './rate-limit.ts'
import { checkGithubInterrupt, githubSignal } from './cancellation.ts'
import { AnonymousAccessDenied } from './access-errors.ts'
import { privateHint, statusError, TransportError } from './http-errors.ts'
export { privateHint } from './http-errors.ts'
import { archiveTooLarge, maxArchiveBytes } from './limits.ts'
import { type Target } from './source.ts'

export type Fetch = typeof fetch

export type GithubProgress = (repository: string) => void

const api = 'https://api.github.com'

const codeload = 'https://codeload.github.com'

const timeoutSeconds = 20

const maxResponseBytes = 4 * 1024 * 1024

const maxRedirects = 3

async function readLimited(response: Response, context: string, limit: number) {
  const tooLarge = new TransportError(
    limit === maxArchiveBytes
      ? archiveTooLarge(context)
      : `Could not ${context}. The GitHub response exceeds ${limit / 1024 / 1024} MiB.`,
  )

  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw tooLarge
  }

  if (!response.body) return Buffer.alloc(0)

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) break

    size += value.byteLength

    if (size > limit) {
      await reader.cancel()
      throw tooLarge
    }

    chunks.push(value)
  }

  return Buffer.concat(chunks)
}

/** Requests a GitHub API route. Returns undefined for HTTP 404 and throws actionable errors otherwise. */
export function getJson(
  fetcher: Fetch,
  target: Target,
  route: string,
  context: string,
  onProgress?: GithubProgress,
): Promise<unknown> {
  return request(fetcher, target, route, context, {
    onProgress,
    read: async (response) => {
      const bytes = await readLimited(response, context, maxResponseBytes)

      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as unknown
      } catch {
        throw new TransportError(
          `Could not ${context}. GitHub returned a response that is not valid JSON.`,
        )
      }
    },
  })
}

export function getArchive(
  fetcher: Fetch,
  target: Target,
  route: string,
  context: string,
  onProgress?: GithubProgress,
): Promise<Buffer | undefined> {
  return request(fetcher, target, route, context, {
    onProgress,
    archive: true,
    read: async (response) => {
      const compressed = await readLimited(response, context, maxArchiveBytes)

      try {
        return gunzipSync(compressed, { maxOutputLength: maxArchiveBytes })
      } catch {
        throw new TransportError(
          `Could not ${context}. The GitHub archive is invalid or expands beyond ${maxArchiveBytes / 1024 / 1024} MiB.`,
        )
      }
    },
  })
}

async function request<T>(
  fetcher: Fetch,
  target: Target,
  route: string,
  context: string,
  options: {
    onProgress: GithubProgress | undefined
    archive?: boolean
    read: (response: Response) => Promise<T>
  },
): Promise<T | undefined> {
  const signal = githubSignal(AbortSignal.timeout(timeoutSeconds * 1000))
  let url = new URL(`${target.route}${route}`, api)

  checkGithubInterrupt()
  options.onProgress?.(`github.com/${target.label}`)

  try {
    for (let hop = 0; ; hop++) {
      checkGithubInterrupt()

      const headers = new Headers({
        Accept: 'application/vnd.github+json',
        'User-Agent': 'mivern-atlas',
        'X-GitHub-Api-Version': '2022-11-28',
      })

      // The archive redirect is signed by GitHub. Never send the API token to codeload.
      if (target.token && url.origin === api)
        headers.set('Authorization', `Bearer ${target.token.value}`)

      const response = await fetcher(url.href, {
        headers,
        redirect: 'manual',
        signal,
      })

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel()
        let next: URL | undefined

        try {
          next = new URL(response.headers.get('location') ?? '', url)
        } catch {
          next = undefined
        }

        const download =
          options.archive &&
          url.origin === api &&
          next?.origin === codeload &&
          !next.username &&
          !next.password

        if (
          !next ||
          (next.origin !== url.origin && !download) ||
          hop >= maxRedirects
        ) {
          throw new TransportError(
            `Could not ${context}. GitHub sent an unexpected redirect, so Atlas stopped the request.`,
          )
        }

        url = next
        continue
      }

      if (response.status === 404) {
        await response.body?.cancel()

        return undefined
      }

      if (response.status === 401 && !target.token) {
        await response.body?.cancel()
        throw new AnonymousAccessDenied(
          `Could not ${context}. GitHub requires authentication.`,
        )
      }

      if (!response.ok) {
        await response.body?.cancel()

        const failure = statusError(
          response,
          context,
          target.token,
          url.origin === codeload,
        )

        throw typeof failure === 'string'
          ? new TransportError(failure)
          : failure
      }

      const result = await options.read(response)
      checkGithubInterrupt()

      return result
    }
  } catch (error) {
    checkGithubInterrupt()

    if (error instanceof AnonymousAccessDenied) throw error
    if (error instanceof GithubRateLimitError) throw error
    if (error instanceof TransportError) throw new Error(error.message)

    if (
      signal.aborted ||
      (error instanceof Error && error.name === 'TimeoutError')
    ) {
      throw new Error(
        `Could not ${context}. GitHub did not respond within ${timeoutSeconds} seconds. Check your network and try again.`,
      )
    }

    throw new Error(
      `Could not ${context}. Cannot reach ${url.hostname}. Check your network connection and proxy settings.`,
    )
  }
}

export function encode(segments: string[]): string {
  return segments.map(encodeURIComponent).join('/')
}

export function unexpected(context: string): Error {
  return new Error(
    `Could not ${context}. GitHub returned an unexpected response.`,
  )
}

export async function repositoryMissing(
  fetcher: Fetch,
  target: Target,
  onProgress?: GithubProgress,
): Promise<Error | undefined> {
  const context = `check ${target.label}`

  if ((await getJson(fetcher, target, '', context, onProgress)) !== undefined)
    return undefined

  const message = `Cannot find GitHub repository ${target.label}.`

  return target.token
    ? new Error(message + privateHint(target))
    : new AnonymousAccessDenied(message)
}
