import { type GithubSource } from '../../src/github/index.ts'

export type Call = {
  url: string
  headers: Headers
  redirect: RequestRedirect | undefined
  signal: boolean
}

export type Handler = (url: string) => Response | Promise<Response>

export const commit = 'a'.repeat(40)

export const other = 'b'.repeat(40)

export const repoRoute = 'https://api.github.com/repos/mivern/handbook'

const saved = {
  GH_TOKEN: process.env.GH_TOKEN,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
}

export function json(value: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(value), { status: 200, ...init })
}

export function github(routes: Record<string, Handler | unknown>) {
  const calls: Call[] = []

  const fetcher = (async (input: string, init: RequestInit = {}) => {
    calls.push({
      url: input,
      headers: new Headers(init.headers),
      redirect: init.redirect,
      signal: init.signal instanceof AbortSignal,
    })

    const route = routes[input]

    if (route === undefined) return new Response('{}', { status: 404 })

    return typeof route === 'function' ? (route as Handler)(input) : json(route)
  }) as unknown as typeof fetch

  return { fetcher, calls }
}

export const source: GithubSource = { repo: 'mivern/handbook', ref: 'main' }

export function clearTokens(): void {
  delete process.env.GH_TOKEN
  delete process.env.GITHUB_TOKEN
}

export function restoreTokens(): void {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}
