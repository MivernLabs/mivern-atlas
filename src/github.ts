import { createHash } from 'node:crypto'

/**
 * A GitHub pack source. `repo` is `owner/repo` or `https://github.com/owner/repo`.
 * `ref` is a branch, a tag, `refs/heads/<name>`, `refs/tags/<name>` or a full commit SHA.
 * `path` is an optional repository subdirectory that scopes every read and listing.
 */
export type GithubSource = { repo: string; ref: string; path?: string }

type Fetch = typeof fetch
type Token = { name: string; value: string }
type Ref =
  | { kind: 'commit'; sha: string }
  | { kind: 'name'; name: string; namespaces: ('heads' | 'tags')[] }
type Target = {
  route: string
  label: string
  ref: Ref
  base: string[]
  token: Token | undefined
}

const api = 'https://api.github.com'
const timeoutSeconds = 20
const maxResponseBytes = 4 * 1024 * 1024
const maxFileBytes = 1024 * 1024
const maxDirectoryEntries = 1000
const maxRedirects = 3
const maxTagDepth = 5
const commitPattern = /^[0-9a-f]{40}$/
const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/
const repoPattern = /^[A-Za-z0-9._-]{1,100}$/
const unsafeSegment = /[\x00-\x1f\x7f\\]/

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function quote(value: string) {
  return JSON.stringify(value.length > 120 ? `${value.slice(0, 120)}…` : value)
}

function parseRepo(input: unknown) {
  const invalid = new Error(
    'Invalid GitHub repository. Use owner/repo or https://github.com/owner/repo without credentials, a query or extra path segments. Pass the ref and subdirectory separately.',
  )
  if (typeof input !== 'string') throw invalid
  const match =
    /^https:\/\/github\.com\/([^/]+)\/([^/]+?)\/?$/.exec(input) ??
    /^([^/:]+)\/([^/]+)$/.exec(input)
  const owner = match?.[1]
  const repo = match?.[2]?.replace(/\.git$/, '')
  if (
    !owner ||
    !repo ||
    !ownerPattern.test(owner) ||
    !repoPattern.test(repo) ||
    repo === '.' ||
    repo === '..'
  )
    throw invalid
  return { owner, repo }
}

function parseRef(input: unknown): Ref {
  if (typeof input !== 'string' || input === '') {
    throw new Error(
      'Missing GitHub ref. Use a branch, a tag or a full 40-character commit SHA.',
    )
  }
  if (/^[0-9a-f]{40}$/i.test(input))
    return { kind: 'commit', sha: input.toLowerCase() }
  const components = input.split('/')
  if (
    input.length > 255 ||
    /[\x00-\x20\x7f~^:?*[\\]/.test(input) ||
    input.startsWith('-') ||
    input === 'HEAD' ||
    input === '@' ||
    input.includes('..') ||
    input.includes('@{') ||
    input.endsWith('.') ||
    components.some(
      (part) => part === '' || part.startsWith('.') || part.endsWith('.lock'),
    )
  ) {
    throw new Error(
      `Invalid GitHub ref ${quote(input)}. Use a branch, a tag or a full 40-character commit SHA.`,
    )
  }
  const qualified = /^refs\/(heads|tags)\/(.+)$/.exec(input)
  if (qualified)
    return {
      kind: 'name',
      name: qualified[2]!,
      namespaces: [qualified[1] as 'heads' | 'tags'],
    }
  if (input.startsWith('refs/')) {
    throw new Error(
      `Unsupported GitHub ref ${quote(input)}. Use refs/heads/<branch>, refs/tags/<tag> or a full commit SHA.`,
    )
  }
  return { kind: 'name', name: input, namespaces: ['heads', 'tags'] }
}

function parsePath(
  input: unknown,
  label: string,
  allowRoot: boolean,
): string[] {
  if (typeof input !== 'string')
    throw new Error(`Expected the ${label} to be a string.`)
  if (input === '' && allowRoot) return []
  const segments = input.split('/')
  if (
    input.length > 1024 ||
    segments.some(
      (part) =>
        part === '' ||
        part === '.' ||
        part === '..' ||
        unsafeSegment.test(part),
    )
  ) {
    throw new Error(
      `Invalid ${label} ${quote(input)}. Use a relative path with "/" separators and no empty, ".", ".." or backslash segments.`,
    )
  }
  return segments
}

function parseCommit(input: unknown) {
  if (typeof input !== 'string' || !commitPattern.test(input)) {
    throw new Error(
      'Expected a full 40-character lowercase commit SHA. Resolve the ref with resolveGithubCommit first.',
    )
  }
  return input
}

function readToken(): Token | undefined {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
    const value = process.env[name]?.trim()
    if (!value) continue
    if (!/^[\x21-\x7e]+$/.test(value)) {
      throw new Error(
        `${name} contains whitespace or non-printable characters. Set it to a GitHub token or unset it.`,
      )
    }
    return { name, value }
  }
  return undefined
}

function parseSource(source: GithubSource): Target {
  if (!record(source))
    throw new Error('Expected a GitHub source with repo and ref fields.')
  const { owner, repo } = parseRepo(source.repo)
  const ref = parseRef(source.ref)
  const base =
    source.path === undefined ? [] : parsePath(source.path, 'source path', true)
  return {
    route: `/repos/${owner}/${repo}`,
    label: `${owner}/${repo}`,
    ref,
    base,
    token: readToken(),
  }
}

function encode(segments: string[]) {
  return segments.map(encodeURIComponent).join('/')
}

function privateHint(target: Target) {
  return target.token
    ? ` Check that the token in ${target.token.name} can read ${target.label}.`
    : ' If the repository is private, set GH_TOKEN or GITHUB_TOKEN to a token with read access.'
}

function statusError(
  response: Response,
  context: string,
  token: Token | undefined,
) {
  const { status, headers } = response
  if (status === 401) {
    return token
      ? `Could not ${context}. GitHub rejected the token in ${token.name}. Refresh it, or unset it for public repositories.`
      : `Could not ${context}. GitHub requires authentication. Set GH_TOKEN or GITHUB_TOKEN.`
  }
  if (
    (status === 403 || status === 429) &&
    (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'))
  ) {
    const reset = Number(headers.get('x-ratelimit-reset'))
    const when =
      Number.isSafeInteger(reset) && reset > 0
        ? ` It resets at ${new Date(reset * 1000).toISOString()}.`
        : ''
    const advice = token
      ? 'Wait and try again.'
      : 'Set GH_TOKEN or GITHUB_TOKEN for a higher limit, or wait and try again.'
    return `Could not ${context}. The GitHub API rate limit was reached.${when} ${advice}`
  }
  if (status === 403) {
    return `Could not ${context}. GitHub denied access (HTTP 403).${token ? ` Check that the token in ${token.name} has read access.` : ' Set GH_TOKEN or GITHUB_TOKEN if the repository is private.'}`
  }
  if (status >= 500)
    return `Could not ${context}. GitHub returned HTTP ${status}. Try again later.`
  return `Could not ${context}. GitHub returned unexpected HTTP ${status}.`
}

/** An actionable failure raised inside the request loop, distinct from fetch and stream errors. */
class TransportError extends Error {}

async function readLimited(response: Response, context: string) {
  const tooLarge = new TransportError(
    `Could not ${context}. The GitHub response exceeds ${maxResponseBytes / 1024 / 1024} MiB.`,
  )
  if (Number(response.headers.get('content-length')) > maxResponseBytes) {
    await response.body?.cancel()
    throw tooLarge
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxResponseBytes) {
      await reader.cancel()
      throw tooLarge
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** Requests a GitHub API route. Returns undefined for HTTP 404 and throws actionable errors otherwise. */
async function getJson(
  fetcher: Fetch,
  target: Target,
  route: string,
  context: string,
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutSeconds * 1000)
  let url = new URL(`${target.route}${route}`, api)
  try {
    for (let hop = 0; ; hop++) {
      const headers = new Headers({
        Accept: 'application/vnd.github+json',
        'User-Agent': 'mivern-atlas',
        'X-GitHub-Api-Version': '2022-11-28',
      })
      // The token is only ever attached to the fixed GitHub API origin; redirects elsewhere are refused below.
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
        if (!next || next.origin !== api || hop >= maxRedirects) {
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
      if (!response.ok) {
        await response.body?.cancel()
        throw new TransportError(statusError(response, context, target.token))
      }
      const text = await readLimited(response, context)
      try {
        return JSON.parse(text)
      } catch {
        throw new TransportError(
          `Could not ${context}. GitHub returned a response that is not valid JSON.`,
        )
      }
    }
  } catch (error) {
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
      `Could not ${context}. Cannot reach api.github.com. Check your network connection and proxy settings.`,
    )
  }
}

function unexpected(context: string) {
  return new Error(
    `Could not ${context}. GitHub returned an unexpected response.`,
  )
}

async function repositoryMissing(fetcher: Fetch, target: Target) {
  const context = `check ${target.label}`
  return (await getJson(fetcher, target, '', context)) === undefined
    ? new Error(
        `Cannot find GitHub repository ${target.label}.${privateHint(target)}`,
      )
    : undefined
}

/** Resolves the source ref to an exact commit SHA, peeling annotated tags. */
export async function resolveGithubCommit(
  source: GithubSource,
  fetcher: Fetch = fetch,
): Promise<string> {
  const target = parseSource(source)
  const { ref } = target
  if (ref.kind === 'commit') {
    const context = `verify commit ${ref.sha} in ${target.label}`
    const commit = await getJson(
      fetcher,
      target,
      `/git/commits/${ref.sha}`,
      context,
    )
    if (commit === undefined) {
      throw (
        (await repositoryMissing(fetcher, target)) ??
        new Error(
          `Cannot find commit ${ref.sha} in ${target.label}. Check the SHA.`,
        )
      )
    }
    if (!record(commit) || commit.sha !== ref.sha) throw unexpected(context)
    return ref.sha
  }

  const context = `resolve ref ${quote(ref.name)} in ${target.label}`
  const results = await Promise.all(
    ref.namespaces.map(async (namespace) => ({
      namespace,
      value: await getJson(
        fetcher,
        target,
        `/git/ref/${namespace}/${encode(ref.name.split('/'))}`,
        context,
      ),
    })),
  )
  const found = results.filter(({ value }) => value !== undefined)
  if (found.length > 1) {
    throw new Error(
      `GitHub ref ${quote(ref.name)} in ${target.label} names both a branch and a tag. Use refs/heads/${ref.name} or refs/tags/${ref.name}.`,
    )
  }
  const match = found[0]
  if (!match) {
    throw (
      (await repositoryMissing(fetcher, target)) ??
      new Error(
        `Cannot find ${ref.namespaces.length > 1 ? 'a branch or tag' : ref.namespaces[0] === 'heads' ? 'branch' : 'tag'} ${quote(ref.name)} in ${target.label}. Check the ref, or pin a full 40-character commit SHA.`,
      )
    )
  }
  const { namespace, value } = match
  if (!record(value) || value.ref !== `refs/${namespace}/${ref.name}`)
    throw unexpected(context)
  let object = value.object
  for (let depth = 0; depth <= maxTagDepth; depth++) {
    if (
      !record(object) ||
      typeof object.sha !== 'string' ||
      !commitPattern.test(object.sha)
    )
      throw unexpected(context)
    if (object.type === 'commit') return object.sha
    if (object.type !== 'tag' || depth === maxTagDepth) {
      throw new Error(
        `GitHub ref ${quote(ref.name)} in ${target.label} does not point to a commit. Use a branch, a commit tag or a full commit SHA.`,
      )
    }
    const tag = await getJson(
      fetcher,
      target,
      `/git/tags/${object.sha}`,
      context,
    )
    if (!record(tag) || tag.sha !== object.sha) throw unexpected(context)
    object = tag.object
  }
  throw unexpected(context)
}

function describe(segments: string[]) {
  return segments.length === 0 ? 'the repository root' : segments.join('/')
}

/** Reads a UTF-8 file at `path`, relative to the source path, from an exact commit. Symbolic links are refused. */
export async function readGithubFile(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
): Promise<Uint8Array> {
  const target = parseSource(source)
  const sha = parseCommit(commit)
  const segments = [...target.base, ...parsePath(path, 'file path', false)]
  const full = segments.join('/')
  const context = `read ${full} from ${target.label} at ${sha}`
  const value = await getJson(
    fetcher,
    target,
    `/contents/${encode(segments)}?ref=${sha}`,
    context,
  )
  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target)) ??
      new Error(
        `Cannot find ${full} in ${target.label} at commit ${sha}. Check the source path and file name.`,
      )
    )
  }
  if (Array.isArray(value))
    throw new Error(`${full} in ${target.label} is a directory, not a file.`)
  if (!record(value) || typeof value.type !== 'string')
    throw unexpected(context)
  if (value.type !== 'file' || value.path !== full) {
    throw new Error(
      `${full} in ${target.label} is not a regular file. Atlas does not follow symbolic links or submodules.`,
    )
  }
  if (
    typeof value.size !== 'number' ||
    !Number.isSafeInteger(value.size) ||
    value.size < 0
  )
    throw unexpected(context)
  if (value.size > maxFileBytes) {
    throw new Error(
      `${full} in ${target.label} is ${value.size} bytes. Atlas reads source files up to ${maxFileBytes / 1024 / 1024} MiB.`,
    )
  }
  if (
    value.encoding !== 'base64' ||
    typeof value.content !== 'string' ||
    typeof value.sha !== 'string'
  )
    throw unexpected(context)
  const encoded = value.content.replace(/\n/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0)
    throw unexpected(context)
  const bytes = Buffer.from(encoded, 'base64')
  const blob = createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')
  if (bytes.length !== value.size || blob !== value.sha) {
    throw new Error(
      `Could not ${context}. The content does not match its Git object ID. Try again.`,
    )
  }
  return bytes
}

export async function readGithubText(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
): Promise<string> {
  const bytes = await readGithubFile(source, commit, path, fetcher)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${path} in ${source.repo} is not valid UTF-8 text.`)
  }
}

/**
 * Lists regular file names in `path`, relative to the source path ("" for the source root), at an exact commit.
 * Directories, symbolic links, submodules and names that are unsafe as path segments are omitted. Names are sorted.
 */
export async function listGithubEntries(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
) {
  const target = parseSource(source)
  const sha = parseCommit(commit)
  const segments = [...target.base, ...parsePath(path, 'directory path', true)]
  const where = describe(segments)
  const context = `list ${where} in ${target.label} at ${sha}`
  const route =
    segments.length === 0
      ? `/contents?ref=${sha}`
      : `/contents/${encode(segments)}?ref=${sha}`
  const value = await getJson(fetcher, target, route, context)
  if (value === undefined) {
    throw (
      (await repositoryMissing(fetcher, target)) ??
      new Error(
        `Cannot find directory ${where} in ${target.label} at commit ${sha}. Check the source path.`,
      )
    )
  }
  if (!Array.isArray(value))
    throw new Error(`${where} in ${target.label} is not a directory.`)
  if (value.length >= maxDirectoryEntries) {
    throw new Error(
      `${where} in ${target.label} has ${maxDirectoryEntries} or more entries. Split the packs into smaller directories.`,
    )
  }
  const prefix = segments.length === 0 ? '' : `${segments.join('/')}/`
  const seen = new Set<string>()
  const entries: { name: string; type: string }[] = []
  for (const entry of value) {
    if (
      !record(entry) ||
      typeof entry.name !== 'string' ||
      typeof entry.type !== 'string' ||
      entry.name === '' ||
      entry.name.includes('/') ||
      entry.path !== prefix + entry.name ||
      seen.has(entry.name)
    ) {
      throw unexpected(context)
    }
    seen.add(entry.name)
    if (
      entry.name !== '.' &&
      entry.name !== '..' &&
      !unsafeSegment.test(entry.name)
    ) {
      entries.push({ name: entry.name, type: entry.type })
    }
  }
  return entries.sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  )
}

export async function listGithubDirectory(
  source: GithubSource,
  commit: string,
  path: string,
  fetcher: Fetch = fetch,
): Promise<string[]> {
  return (await listGithubEntries(source, commit, path, fetcher))
    .filter((entry) => entry.type === 'file')
    .map((entry) => entry.name)
}
