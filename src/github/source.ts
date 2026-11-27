import { record } from '../json/index.ts'

/**
 * A GitHub pack source. `repo` is `owner/repo` or `https://github.com/owner/repo`.
 * `ref` is a branch, a tag, `refs/heads/<name>`, `refs/tags/<name>` or a full commit SHA.
 * `path` is an optional repository subdirectory that scopes every read and listing.
 */
export type GithubSource = { repo: string; ref: string; path?: string }

export type Token = { name: string; value: string }

type Ref =
  | { kind: 'commit'; sha: string }
  | { kind: 'name'; name: string; namespaces: ('heads' | 'tags')[] }

export type Target = {
  route: string
  label: string
  ref: Ref
  base: string[]
  token: Token | undefined
}

export const commitPattern = /^[0-9a-f]{40}$/

const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/

const repoPattern = /^[A-Za-z0-9._-]{1,100}$/

export const unsafeSegment = /[\x00-\x1f\x7f\\]/

export function quote(value: string): string {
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

export function parsePath(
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

export function parseCommit(input: unknown): string {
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

export function parseSource(source: GithubSource): Target {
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
