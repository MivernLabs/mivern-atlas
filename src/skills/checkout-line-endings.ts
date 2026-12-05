import { relative } from 'node:path'
import {
  commandWord,
  inside,
  portablePath,
  toLf,
  tryPhysicalPath,
} from '../files/index.ts'
import { runGit, skillFolderAttribute } from '../git/index.ts'
import { digest } from './resources.ts'
import { sourceFolder } from './sources.ts'
import { maxBytes, type SkillFile } from './state/index.ts'

export function skillLineEndingMismatch(options: {
  scopeRoot: string
  source: string
  locate: (route: string) => string
  files: SkillFile[]
  pinned: string
}): string | undefined {
  const { scopeRoot, source, locate, files, pinned } = options
  const folder = sourceFolder(source, locate)

  if (folder === undefined) return undefined

  const headline =
    'The source differs from its lock only in LF and CRLF line endings.'

  const fallback = `${headline} Restore the pinned bytes in "${portablePath(folder)}", then rerun the command.`
  const cwd = tryPhysicalPath(folder)

  const git = (args: string[]) =>
    cwd === undefined
      ? undefined
      : runGit({
          root: inside(scopeRoot, cwd) ? scopeRoot : cwd,
          cwd,
          args,
        })

  if (
    !matchesLineEndings(files, pinned, () => '\n') &&
    !matchesLineEndings(files, pinned, () => '\r\n')
  ) {
    // Git can convert some files while leaving others alone, including
    // binary resources that also contain CRLF byte sequences.
    const index = indexedLineEndings(
      git(['ls-files', '--eol', '-z', '--', '.']),
    )

    if (!matchesLineEndings(files, pinned, (path) => index.get(path)))
      return undefined
  }

  if (cwd === undefined) return fallback

  const output = git(['rev-parse', '--show-toplevel'])
  const root = output?.toString('utf8').replace(/\r?\n$/, '')

  if (!root || !inside(root, cwd)) return fallback

  const route = portablePath(relative(root, cwd))
  const gitRoot = commandWord(portablePath(root))
  const gitRoute = commandWord(route || '.')
  const end = process.platform === 'win32' ? "'--'" : '--'

  if (gitRoot === undefined || gitRoute === undefined) return fallback

  const rule = route ? skillFolderAttribute(route) : '/** -text'

  return (
    `${headline}\n` +
    `If Git tracks the pinned bytes, add this rule to .gitattributes in "${portablePath(root)}".\n` +
    `${rule}\n` +
    'Save any local edits before restoring the indexed files. Then run:\n' +
    `git -C ${gitRoot} --literal-pathspecs restore --worktree ${end} ${gitRoute}`
  )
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
