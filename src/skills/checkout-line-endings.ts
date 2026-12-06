import { dirname, join, relative } from 'node:path'
import {
  commandWord,
  fileIdentity,
  inside,
  pathLinkStatus,
  portablePath,
  stat,
  toLf,
  tryPhysicalPath,
  unprintablePathReason,
  type PathValue,
} from '../files/index.ts'
import { AtlasError } from '../errors/index.ts'
import {
  attributesPattern,
  gitWorkTree,
  gitWorkTreeStatus,
  runGit,
  textAttributeRule,
} from '../git/index.ts'
import { mark, renderLine, type OutputPart } from '../output/index.ts'
import {
  deleteAdvice,
  heldSource,
  unprovenCopy,
  unprovenReasons,
} from './kept-copy.ts'
import { digest } from './resources.ts'
import { recordRoute } from './routes.ts'
import {
  knownSourceHoldText,
  sourceHoldText,
  type SourceFolders,
} from './source-holders.ts'
import {
  maxBytes,
  type InstallPath,
  type SkillFile,
  type SkillScope,
} from './state/index.ts'

export class SkillLineEndingError extends AtlasError {
  recoveryText(): string {
    return [this.what, this.why, ...this.next.map((step) => renderLine(step))]
      .filter(Boolean)
      .join('\n')
  }
}

type InstalledCopy = {
  requested: string
  installs: readonly InstallPath[] | undefined
  sources: SourceFolders | undefined
  loadedSources: SourceFolders | undefined
  locked: string | undefined
}

export function skillLineEndingMismatch(options: {
  name: string
  root: PathValue
  scope: SkillScope
  folder: string | undefined
  files: SkillFile[]
  pinned: string
  copy?: InstalledCopy
}): SkillLineEndingError | undefined {
  const { name, root, scope, folder, files, pinned, copy } = options

  if (folder === undefined) return undefined

  const user = scope === 'user'
  const scopeRoot = user ? join(root.resolved, '.atlas') : root.resolved
  const cwd = tryPhysicalPath(folder)
  const gitRoot = cwd !== undefined && !inside(scopeRoot, cwd) ? cwd : scopeRoot

  const git = (args: string[]) =>
    cwd === undefined
      ? undefined
      : runGit({
          root: gitRoot,
          cwd,
          args,
        })

  if (
    !matchesLineEndings(files, pinned, () => '\n') &&
    !matchesLineEndings(files, pinned, () => '\r\n')
  ) {
    // Git can leave binary resources alone while converting other files.
    const index = indexedLineEndings(
      git(['ls-files', '--eol', '-z', '--', '.']),
    )

    if (!matchesLineEndings(files, pinned, (path) => index.get(path)))
      return undefined
  }

  const label = (path: string, fallback: string) => {
    if (!inside(root.resolved, path)) return fallback

    const route = portablePath(relative(root.resolved, path))

    return user ? `~/${route}` : route || 'the project root (.)'
  }

  const sync = user ? 'atlas sync --scope user' : 'atlas sync'

  const rerun: OutputPart[] = [
    'Then run ',
    mark('command', sync),
    user ? ' with the same home option, if supplied.' : '.',
  ]

  const headline = `Skill "${name}" differs from its lock only in line endings.`
  const detail = `Atlas found the difference in the ${copy ? 'installed copy' : 'source'} at ${label(cwd ?? folder, 'the selected skill folder')}.`

  const checked =
    copy && cwd !== undefined
      ? gitWorkTreeStatus({ root: gitRoot, cwd })
      : undefined

  let work: string | undefined

  if (copy === undefined && cwd !== undefined) work = gitWorkTree(cwd, git)
  if (checked?.kind === 'inside') work = checked.root

  if (work === undefined || cwd === undefined) {
    const restore = 'Restore the pinned bytes from the original source.'
    let next: (string | OutputPart[])[] = [restore]

    if (copy && checked?.kind === 'outside') {
      next = copyRecovery({ root, scope, folder, copy, pinned, restore })
    } else if (copy) {
      next.unshift(
        'Atlas could not check whether Git tracks the copy, so it prints no command.',
      )
    }

    return new SkillLineEndingError('skill-line-endings', headline, {
      why: detail,
      next: [...next, rerun],
    })
  }

  const route = portablePath(relative(work, cwd))

  const names = route
    ? [route]
    : files
        .map(({ path }) => path)
        .filter((path) => path.toLowerCase() !== '.gitattributes')

  const patterns = names.map((path) => attributesPattern(path, route !== ''))
  const words = names.map((path) => commandWord(path))
  const end = process.platform === 'win32' ? "'--'" : '--'
  const gitFolder = label(work, 'the Git work tree root')
  const init = user ? 'atlas init --scope user' : 'atlas init'
  const rule = patterns.length === 1 ? 'rule' : 'rules'
  const addRule = `Add the following ${rule} to .gitattributes in ${gitFolder}`

  const next: (string | OutputPart[])[] = [
    work === scopeRoot && route !== ''
      ? [
          addRule + ', or run ',
          mark('command', init),
          user ? ' with the same home option, if supplied.' : '.',
        ]
      : addRule + '.',
    ...patterns.map(textAttributeRule),
    'Save local edits. Restore only if the index contains the pinned bytes.',
  ]

  if (words.includes(undefined)) next.push(unprintablePathReason())
  else if (words.length > 0)
    next.push(`From ${gitFolder}, run this command.`, [
      mark(
        'command',
        `git --literal-pathspecs restore --worktree ${end} ${words.join(' ')}`,
      ),
    ])

  if (words.includes(undefined) || words.length === 0)
    next.push('Restore the pinned files by hand.')

  next.push(rerun)

  return new SkillLineEndingError('skill-line-endings', headline, {
    why: detail,
    next,
  })
}

function copyRecovery(options: {
  root: PathValue
  scope: SkillScope
  folder: string
  copy: InstalledCopy
  pinned: string
  restore: string
}): (string | OutputPart[])[] {
  const { root, scope, folder, copy, pinned, restore } = options
  const { requested, installs, sources, loadedSources, locked } = copy

  const kept = (reason: string) => [
    `Atlas prints no delete command because ${reason}.`,
    restore,
  ]

  const parent = pathLinkStatus(dirname(requested))

  if (parent === 'linked')
    return kept("a parent of the copy's folder is a link")
  if (parent === 'unreadable')
    return kept("Atlas could not check the copy's parent path")
  if (!stat(requested)?.isDirectory() || !stat(folder)?.isDirectory())
    return kept('the copy path does not name a real folder')

  const route = recordRoute(root, { requested, destination: folder })

  const record = installs?.find(
    (entry) =>
      entry.requested === route.requested &&
      entry.destination === route.destination,
  )

  const unproven = unprovenCopy(record, fileIdentity(folder))

  if (unproven !== undefined) return kept(unprovenReasons[unproven])
  if (locked !== pinned)
    return kept(
      "Atlas could not match the copy's original bytes to the current lock",
    )
  if (sources === undefined)
    return kept('Atlas could not check the selected skill sources')

  const held =
    heldSource(folder, undefined, sources) ??
    (loadedSources && heldSource(folder, undefined, loadedSources))

  if (held?.kind === 'selected')
    return [knownSourceHoldText(held.match), restore]

  if (held?.kind === 'unpinned') {
    return [
      sourceHoldText(
        held.sources.map(({ name }) => name),
        { uncertain: true },
      ),
      restore,
    ]
  }

  return [
    [
      'Sync reinstalls the copy from the lock.',
      ...deleteAdvice(root, scope, folder, {
        name: 'the copy',
        Name: 'The copy',
        folder: 'the copy',
      }),
    ],
  ]
}

function indexedLineEndings(output: Buffer | undefined): Map<string, string> {
  const endings = new Map<string, string>()

  for (const entry of output?.toString('utf8').split('\0') ?? []) {
    const match = /^i\/(lf|crlf) +w\/(lf|crlf|mixed) +[^\t]*\t([\s\S]+)$/.exec(
      entry,
    )

    if (match?.[3] !== undefined && match[1] !== match[2])
      endings.set(match[3], match[1] === 'lf' ? '\n' : '\r\n')
  }

  return endings
}

// Hash candidate bytes only to explain a refusal. The accepted pin and
// installed copies always use the original bytes.
function matchesLineEndings(
  files: SkillFile[],
  pinned: string,
  ending: (path: string) => string | undefined,
): boolean {
  let changed = false
  let size = 0

  const candidate = files.map((file) => {
    const newline = ending(file.path)
    size += file.bytes.length

    if (newline === undefined) return file

    const current = Buffer.from(
      file.bytes.buffer,
      file.bytes.byteOffset,
      file.bytes.byteLength,
    ).toString('latin1')

    const converted = toLf(current).replaceAll('\n', newline)

    if (converted === current) return file

    changed = true
    size += converted.length - current.length

    return { ...file, bytes: Buffer.from(converted, 'latin1') }
  })

  return changed && size <= maxBytes && digest(candidate) === pinned
}
