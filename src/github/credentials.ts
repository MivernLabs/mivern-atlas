import { runTool, toolEnvironment } from '../git/index.ts'
import { checkGithubInterrupt, githubSignal } from './cancellation.ts'
import { type Token } from './source.ts'

export const privateCredentials =
  'For private repositories, Atlas tries GH_TOKEN, GITHUB_TOKEN, the gh login for github.com, then Git with your HTTPS credential helpers, then your SSH keys.'

export function readToken(): Token | undefined {
  const env = toolEnvironment()

  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
    const value = env[name]?.trim()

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

export async function ghToken(
  projectRoot?: string,
): Promise<Token | undefined> {
  checkGithubInterrupt()

  const result = await runTool({
    name: 'gh',
    projectRoot,
    cwd: process.cwd(),
    args: ['auth', 'token', '--hostname', 'github.com'],
    env: {
      ...toolEnvironment(),
      GH_TOKEN: '',
      GITHUB_TOKEN: '',
      GH_DEBUG: '',
      GH_PROMPT_DISABLED: '1',
    },
    signal: githubSignal(AbortSignal.timeout(3000)),
    maxBuffer: 4096,
  })

  checkGithubInterrupt()

  if (result.kind !== 'ok') return undefined

  const value = result.stdout.toString().trim()

  return /^[\x21-\x7e]+$/.test(value) ? { name: 'gh login', value } : undefined
}
