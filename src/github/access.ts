import { AsyncLocalStorage } from 'node:async_hooks'
import { AnonymousAccessDenied, GitAccessFailed } from './access-errors.ts'
import { GithubGit, type GithubGitOptions } from './git-transport.ts'
import { ghToken, privateCredentials, readToken } from './credentials.ts'
import { type Token, type Target } from './source.ts'

type Session = {
  git?: GithubGit
  projectRoot?: string
  privateRepositories: Set<string>
  token?: Promise<Token | undefined>
}

const session = new AsyncLocalStorage<Session>()

export async function withGithubSession<T>(
  run: () => Promise<T>,
  options: GithubGitOptions & { useLocalTools: boolean },
): Promise<T> {
  const current: Session = {
    git: options.useLocalTools ? new GithubGit(options) : undefined,
    projectRoot: options.projectRoot,
    privateRepositories: new Set(),
  }

  try {
    return await session.run(current, run)
  } finally {
    await current.git?.close()
  }
}

export async function accessGithub<T>(options: {
  target: Target
  rest: (target: Target) => Promise<T>
  git: (client: GithubGit) => Promise<T>
}): Promise<T> {
  const { target, rest, git } = options
  const current = session.getStore()
  const token = readToken()

  if (!current?.git) {
    try {
      return await rest({ ...target, token })
    } catch (error) {
      if (!(error instanceof AnonymousAccessDenied)) throw error

      throw new Error(`${error.message} ${privateCredentials}`)
    }
  }

  const selected =
    token ?? (await (current.token ??= ghToken(current.projectRoot)))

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
