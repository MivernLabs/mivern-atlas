import { AsyncLocalStorage } from 'node:async_hooks'
import { AnonymousAccessDenied, GitAccessFailed } from './access-errors.ts'
import { GithubGit, type GitRemote } from './git-transport.ts'
import { ghToken, privateCredentials, readToken } from './credentials.ts'
import { type Token, type Target } from './source.ts'

type Session = {
  git: GithubGit
  privateRepositories: Set<string>
  token?: Promise<Token | undefined>
}

const session = new AsyncLocalStorage<Session>()

export async function withGithubSession<T>(
  run: () => Promise<T>,
  remote?: GitRemote,
): Promise<T> {
  const current: Session = {
    git: new GithubGit(remote),
    privateRepositories: new Set(),
  }

  try {
    return await session.run(current, run)
  } finally {
    await current.git.close()
  }
}

export async function accessGithub<T>(
  target: Target,
  useLocalTools: boolean,
  rest: (target: Target) => Promise<T>,
  git: (client: GithubGit) => Promise<T>,
): Promise<T> {
  const current = session.getStore()
  const token = readToken()

  // An injected HTTP transport can be used without consulting machine credentials.
  if (!current && !useLocalTools) {
    try {
      return await rest({ ...target, token })
    } catch (error) {
      if (!(error instanceof AnonymousAccessDenied)) throw error

      throw new Error(`${error.message} ${privateCredentials}`)
    }
  }

  if (!current)
    return withGithubSession(() =>
      accessGithub(target, useLocalTools, rest, git),
    )

  const selected = token ?? (await (current.token ??= ghToken()))

  if (selected) return rest({ ...target, token: selected })

  if (current.privateRepositories.has(target.label)) return git(current.git)

  try {
    return await rest(target)
  } catch (error) {
    if (!(error instanceof AnonymousAccessDenied)) throw error

    current.privateRepositories.add(target.label)

    try {
      return await git(current.git)
    } catch (failure) {
      if (!(failure instanceof GitAccessFailed)) throw failure

      throw new GitAccessFailed(`${error.message} ${failure.message}`)
    }
  }
}
