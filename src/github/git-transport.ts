import { mkdtemp, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type CommandResult } from '../git/index.ts'
import { GitAccessFailed } from './access-errors.ts'
import { checkGithubInterrupt } from './cancellation.ts'
import { privateCredentials } from './credentials.ts'
import { archiveTooLarge, maxArchiveBytes, maxFileBytes } from './limits.ts'
import { removeSnapshot, removeTemporary } from './git-temporary.ts'
import { acceptsGitRemote } from './git-remote.ts'
import { parseGitTree, type GitEntry } from './git-tree.ts'
import {
  runGithubGit,
  type GithubGitCommand,
  type GitProtocol,
} from './git-command.ts'
import { commitPattern, type Target } from './source.ts'

export type GitRemote = (label: string, protocol: GitProtocol) => string
export type GithubGitOptions = {
  remote?: GitRemote
  projectRoot?: string
  command?: GithubGitCommand
}

export class GitObjectNotCommit extends Error {}
export type GitSnapshot = {
  entries: ReadonlyMap<string, GitEntry>
  read: (entry: GitEntry) => Promise<Buffer>
}

const defaultRemote: GitRemote = (label, protocol) =>
  protocol === 'https'
    ? `https://github.com/${label}.git`
    : `git@github.com:${label}.git`

const rejected = (context: string) =>
  new Error(`Could not ${context}. Git returned an unexpected response.`)

export class GithubGit {
  private readonly snapshots = new Map<string, Promise<GitSnapshot>>()
  private readonly temporary = new Set<string>()

  private readonly httpsFailures = new Map<string, string>()
  private readonly remote: GitRemote
  private readonly command: GithubGitCommand

  constructor(options: GithubGitOptions = {}) {
    this.remote = options.remote ?? defaultRemote
    const run = options.command ?? runGithubGit

    this.command = (input) =>
      run({ ...input, projectRoot: options.projectRoot })
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.snapshots.values())
    await Promise.all([...this.temporary].map(removeSnapshot))
  }

  async refs(
    target: Target,
    refs: string[],
  ): Promise<ReadonlyMap<string, string>> {
    const cwd = await mkdtemp(join(tmpdir(), 'atlas-git-'))
    const context = `list refs in ${target.label}`

    try {
      return await this.tryRemotes(
        target,
        cwd,
        context,
        async (url, protocol) => {
          const output = await this.command({
            cwd,
            protocol,
            args: ['ls-remote', '--', url, ...refs],
          })

          if (output.kind !== 'ok') return output

          const found = new Map<string, string>()

          for (const line of output.stdout
            .toString('utf8')
            .trimEnd()
            .split(/\r?\n/)) {
            if (!line) continue

            const [sha, ref] = line.split('\t')

            if (!sha || !commitPattern.test(sha) || !ref)
              throw rejected(context)
            if (refs.includes(ref)) found.set(ref, sha)
          }

          return { kind: 'ok', value: found }
        },
      )
    } finally {
      await removeTemporary(cwd)
    }
  }

  snapshot(target: Target, sha: string): Promise<GitSnapshot> {
    const key = JSON.stringify([target.label, target.base, sha])
    const existing = this.snapshots.get(key)

    if (existing) return existing

    const snapshot = this.fetchSnapshot(target, sha)
    this.snapshots.set(key, snapshot)

    return snapshot
  }

  private async fetchSnapshot(
    target: Target,
    sha: string,
  ): Promise<GitSnapshot> {
    const context = `fetch commit ${sha} in ${target.label}`
    const cwd = await mkdtemp(join(tmpdir(), 'atlas-git-'))
    this.temporary.add(cwd)

    const initialized = await this.command({
      cwd,
      protocol: 'https',
      args: ['init', '--bare', '--template=', '--object-format=sha1'],
    })

    if (initialized.kind !== 'ok')
      throw unavailable(context, [
        gitFailure('https', initialized.kind),
        gitFailure('ssh', initialized.kind),
      ])

    return this.tryRemotes(target, cwd, context, async (url, protocol) => {
      const fetched = await this.command({
        cwd,
        protocol,
        args: [
          '-c',
          'fetch.unpackLimit=1',
          'fetch',
          '--depth=1',
          '--no-tags',
          '--no-auto-maintenance',
          '--',
          url,
          sha,
        ],
      })

      const source = `Git over ${protocol === 'https' ? 'HTTPS' : 'SSH'}`

      const oversized = () =>
        new Error(`${archiveTooLarge(context)} Atlas used ${source}.`)

      const packDir = join(cwd, 'objects', 'pack')
      let packed = 0

      for (const name of await readdir(packDir)) {
        if (name.endsWith('.pack'))
          packed += (await stat(join(packDir, name))).size
        if (packed > maxArchiveBytes) throw oversized()
      }

      if (fetched.kind !== 'ok') return fetched

      const type = await this.command({
        cwd,
        protocol,
        args: ['cat-file', '-t', sha],
      })

      if (type.kind !== 'ok') return type
      if (type.stdout.toString().trim() !== 'commit')
        throw new GitObjectNotCommit(
          `Cannot find commit ${sha} in ${target.label}. Check the SHA.`,
        )

      const base = target.base.join('/')

      const listing = await this.command({
        cwd,
        protocol,
        args: [
          '--literal-pathspecs',
          'ls-tree',
          '-r',
          '-t',
          '-l',
          '-z',
          '--full-tree',
          sha,
          '--',
          ...(base ? [base] : []),
        ],
      })

      if (listing.kind !== 'ok') return listing

      const command = this.command

      const entries = parseGitTree(
        listing.stdout,
        () => rejected(context),
        oversized,
      )

      return {
        kind: 'ok',
        value: {
          entries,
          async read(entry) {
            const blob = await command({
              cwd,
              protocol,
              args: ['cat-file', 'blob', entry.sha],
              maxBuffer: maxFileBytes,
            })

            if (blob.kind !== 'ok')
              throw unavailable(`read ${entry.path} in ${target.label}`, [
                gitFailure(protocol, blob.kind),
              ])

            return blob.stdout
          },
        },
      }
    })
  }

  private async tryRemotes<T>(
    target: Target,
    cwd: string,
    context: string,
    read: (
      url: string,
      protocol: GitProtocol,
    ) => Promise<
      { kind: 'ok'; value: T } | Exclude<CommandResult, { kind: 'ok' }>
    >,
  ): Promise<T> {
    const previousHttpsFailure = this.httpsFailures.get(target.label)
    const failures = previousHttpsFailure ? [previousHttpsFailure] : []

    const protocols: GitProtocol[] = previousHttpsFailure
      ? ['ssh']
      : ['https', 'ssh']

    const recordFailure = (
      protocol: GitProtocol,
      reason: Parameters<typeof gitFailure>[1],
    ) => {
      const failure = gitFailure(protocol, reason)
      failures.push(failure)

      if (protocol === 'https') this.httpsFailures.set(target.label, failure)
    }

    for (const protocol of protocols) {
      checkGithubInterrupt()
      const url = this.remote(target.label, protocol)

      const effective = await this.command({
        cwd,
        protocol,
        args: ['ls-remote', '--get-url', '--', url],
      })

      if (effective.kind !== 'ok') {
        recordFailure(protocol, effective.kind)

        if (effective.kind === 'missing') {
          if (protocol === 'https') failures.push(gitFailure('ssh', 'missing'))

          break
        }

        continue
      }

      if (
        !acceptsGitRemote(
          url,
          effective.stdout.toString().trim(),
          target.label,
          protocol,
        )
      ) {
        recordFailure(protocol, 'rewritten')
        continue
      }

      const result = await read(url, protocol)

      if (result.kind === 'ok') return result.value

      recordFailure(protocol, result.kind)
    }

    throw unavailable(context, failures)
  }
}

function gitFailure(
  protocol: GitProtocol,
  reason: 'missing' | 'failed' | 'timeout' | 'rewritten',
): string {
  const source = `Git over ${protocol === 'https' ? 'HTTPS' : 'SSH'}`

  if (reason === 'missing')
    return `${source} unavailable because Git is missing`
  if (reason === 'rewritten')
    return `${source} skipped because Git rewrote the URL`

  return reason === 'timeout' ? `${source} timed out` : `${source} failed`
}

function unavailable(context: string, failures: string[]): GitAccessFailed {
  return new GitAccessFailed(
    `Could not ${context}. ${failures.join('; ')}. ${privateCredentials}`,
  )
}
