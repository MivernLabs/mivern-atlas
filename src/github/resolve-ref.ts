import { record } from '../json/index.ts'
import {
  type Fetch,
  type GithubProgress,
  getJson,
  encode,
  unexpected,
  repositoryMissing,
} from './transport.ts'
import {
  type GithubSource,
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
        onProgress,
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
      (await repositoryMissing(fetcher, target, onProgress)) ??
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
      onProgress,
    )

    if (!record(tag) || tag.sha !== object.sha) throw unexpected(context)

    object = tag.object
  }

  throw unexpected(context)
}
