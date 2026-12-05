import { record } from '../json/index.ts'
import { GitObjectNotCommit } from './git-transport.ts'
import { accessGithub } from './access.ts'
import {
  type Fetch,
  type GithubProgress,
  getJson,
  encode,
  unexpected,
  repositoryMissing,
  privateHint,
} from './transport.ts'
import {
  type GithubSource,
  type Target,
  parseSource,
  quote,
  commitPattern,
} from './source.ts'

const maxTagDepth = 5

/** Resolves the source ref to an exact commit SHA, peeling annotated tags. */
export async function resolveGithubCommit(
  source: GithubSource,
  fetcher: Fetch = fetch,
  onProgress?: GithubProgress,
): Promise<string> {
  const target = parseSource(source)

  return accessGithub({
    target,
    rest: (active) => resolveRestCommit(active, fetcher, onProgress),
    async git(git) {
      onProgress?.(`github.com/${target.label}`)
      const { ref } = target

      if (ref.kind === 'commit') {
        try {
          await git.snapshot(target, ref.sha)
        } catch (error) {
          if (error instanceof GitObjectNotCommit)
            throw missingCommit(target, ref.sha)

          throw error
        }

        return ref.sha
      }

      const refs = ref.namespaces.map(
        (namespace) => `refs/${namespace}/${ref.name}`,
      )

      const advertised = await git.refs(
        target,
        refs.flatMap((name) => [name, name + '^{}']),
      )

      const found = refs.filter((name) => advertised.has(name))
      checkAmbiguous(target, ref.name, found.length)
      const name = found[0]

      if (!name) throw missingRef(target, ref)

      const sha = advertised.get(name + '^{}') ?? advertised.get(name)

      if (!sha)
        throw unexpected(`resolve ref ${quote(ref.name)} in ${target.label}`)

      if (name.startsWith('refs/tags/')) {
        try {
          await git.snapshot(target, sha)
        } catch (error) {
          if (error instanceof GitObjectNotCommit)
            throw nonCommitRef(target, ref.name)

          throw error
        }
      }

      return sha
    },
  })
}

async function resolveRestCommit(
  target: Target,
  fetcher: Fetch,
  onProgress: GithubProgress | undefined,
): Promise<string> {
  const { ref } = target

  if (ref.kind === 'commit') {
    const context = `verify commit ${ref.sha} in ${target.label}`

    const commit = await getJson(
      fetcher,
      target,
      `/git/commits/${ref.sha}`,
      context,
      onProgress,
    )

    if (commit === undefined) {
      throw (
        (await repositoryMissing(fetcher, target, onProgress)) ??
        missingCommit(target, ref.sha)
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
        onProgress,
      ),
    })),
  )

  const found = results.filter(({ value }) => value !== undefined)

  checkAmbiguous(target, ref.name, found.length)

  const match = found[0]

  if (!match) {
    throw (
      (await repositoryMissing(fetcher, target, onProgress)) ??
      missingRef(target, ref)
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
      throw nonCommitRef(target, ref.name)
    }

    const tag = await getJson(
      fetcher,
      target,
      `/git/tags/${object.sha}`,
      context,
      onProgress,
    )

    if (!record(tag) || tag.sha !== object.sha) throw unexpected(context)

    object = tag.object
  }

  throw unexpected(context)
}

function checkAmbiguous(target: Target, name: string, matches: number): void {
  if (matches > 1) {
    throw new Error(
      `GitHub ref ${quote(name)} in ${target.label} names both a branch and a tag. Use refs/heads/${name} or refs/tags/${name}.`,
    )
  }
}

function missingRef(
  target: Target,
  ref: Extract<Target['ref'], { kind: 'name' }>,
): Error {
  const kind =
    ref.namespaces.length > 1
      ? 'a branch or tag'
      : ref.namespaces[0] === 'heads'
        ? 'branch'
        : 'tag'

  return new Error(
    `Cannot find ${kind} ${quote(ref.name)} in ${target.label}. Check the ref, or pin a full 40-character commit SHA.${target.token ? privateHint(target) : ''}`,
  )
}

function nonCommitRef(target: Target, name: string): Error {
  return new Error(
    `GitHub ref ${quote(name)} in ${target.label} does not point to a commit. Use a branch, a commit tag or a full commit SHA.`,
  )
}

function missingCommit(target: Target, sha: string): Error {
  return new Error(
    `Cannot find commit ${sha} in ${target.label}. Check the SHA.${target.token ? privateHint(target) : ''}`,
  )
}
