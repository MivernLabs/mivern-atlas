import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type CommandResult } from '../git/index.ts'
import { GitAccessFailed } from './access-errors.ts'
import { checkGithubInterrupt } from './cancellation.ts'
import { privateCredentials } from './credentials.ts'
import { archiveTooLarge, maxArchiveBytes, maxFileBytes } from './limits.ts'
import { runGithubGit, type GitProtocol } from './git-command.ts'
import { commitPattern, type Target } from './source.ts'

export type GitRemote = (label: string, protocol: GitProtocol) => string
export type GitEntry = { path: string; sha: string; size: number; type: string }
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

  constructor(private readonly remote: GitRemote = defaultRemote) {}

  async close(): Promise<void> {
    await Promise.allSettled(this.snapshots.values())
    await Promise.all([...this.temporary].map(removeTemporary))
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
          const output = await runGithubGit(
            cwd,
            protocol,
            ['ls-remote', '--', url, ...refs],
            maxArchiveBytes,
            url,
          )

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

    const initialized = await runGithubGit(cwd, 'https', [
      'init',
      '--bare',
      '--template=',
      '--object-format=sha1',
    ])

    if (initialized.kind !== 'ok')
      throw unavailable(context, [
        gitFailure('https', initialized.kind),
        gitFailure('ssh', initialized.kind),
      ])

    return this.tryRemotes(target, cwd, context, async (url, protocol) => {
      const fetched = await runGithubGit(
        cwd,
        protocol,
        [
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
        maxArchiveBytes,
        url,
      )

      const source = `git over ${protocol === 'https' ? 'HTTPS' : 'SSH'}`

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

      const type = await runGithubGit(cwd, protocol, ['cat-file', '-t', sha])

      if (type.kind !== 'ok') return type
      if (type.stdout.toString().trim() !== 'commit')
        throw new Error(
          `GitHub object ${sha} in ${target.label} does not point to a commit. Atlas used ${source}.`,
        )

      const base = target.base.join('/')

      const listing = await runGithubGit(cwd, protocol, [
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
      ])

      if (listing.kind !== 'ok') return listing

      const entries = new Map<string, GitEntry>()
      let expanded = 0

      for (const row of new TextDecoder('utf-8', { fatal: true })
        .decode(listing.stdout)
        .split('\0')) {
        if (!row) continue

        const match =
          /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40}) +(-|\d+)\t([\s\S]+)$/.exec(
            row,
          )

        if (!match) throw rejected(context)

        const [, mode, kind, object, length, path] = match

        if (!object || !path || entries.has(path)) throw rejected(context)

        const size = length === '-' ? 0 : Number(length)
        expanded += size

        if (expanded > maxArchiveBytes) throw oversized()

        const type =
          kind === 'tree'
            ? 'dir'
            : kind === 'commit'
              ? 'submodule'
              : mode === '120000'
                ? 'symlink'
                : 'file'

        entries.set(path, { path, sha: object, size, type })
      }

      return {
        kind: 'ok',
        value: {
          entries,
          async read(entry) {
            const blob = await runGithubGit(
              cwd,
              protocol,
              ['cat-file', 'blob', entry.sha],
              maxFileBytes,
            )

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
    const failures: string[] = []

    for (const protocol of ['https', 'ssh'] as const) {
      checkGithubInterrupt()
      const url = this.remote(target.label, protocol)

      const effective = await runGithubGit(cwd, protocol, [
        'ls-remote',
        '--get-url',
        '--',
        url,
      ])

      if (effective.kind !== 'ok') {
        failures.push(gitFailure(protocol, effective.kind))

        if (effective.kind === 'missing') {
          failures.push(gitFailure('ssh', 'missing'))
          break
        }

        continue
      }

      if (effective.stdout.toString().trim() !== url) {
        failures.push(gitFailure(protocol, 'rewritten'))
        continue
      }

      const result = await read(url, protocol)

      if (result.kind === 'ok') return result.value

      failures.push(gitFailure(protocol, result.kind))
    }

    throw unavailable(context, failures)
  }
}

async function removeTemporary(cwd: string): Promise<void> {
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
}

function gitFailure(
  protocol: GitProtocol,
  reason: 'missing' | 'failed' | 'timeout' | 'rewritten',
): string {
  const source = `git over ${protocol === 'https' ? 'HTTPS' : 'SSH'}`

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
