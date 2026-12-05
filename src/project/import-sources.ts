import { dirname, join, relative, sep } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  inside,
  isUnresolvable,
  pathValue,
  readStateDirectory,
  statForRead,
  writePath,
} from '../files/index.ts'
import { escapeHidden, type ImportFormat } from '../guidance/index.ts'
import { codexHome, hosts, userInstruction } from '../hosts/index.ts'
import { type ProjectContext, label } from './context.ts'
import {
  claudeFiles,
  hostDestination,
  isClaudeBridgeLink,
  overrideBoundary,
} from './host-targets.ts'

type Source = {
  path: string
  name: string
  format: ImportFormat
}

type ReadableSource = Source & { readable: string }

export function importSources(
  context: ProjectContext,
  base: string,
  root: boolean,
): ReadableSource[] {
  return context.scope === 'user'
    ? personalSources(context)
    : projectSources(context, base, root)
}

export function importDirectory(
  context: ProjectContext,
  directory: string,
  boundary = context.root,
): string {
  const user = context.scope === 'user'

  const root =
    user && !inside(boundary, directory) ? pathValue(boundary) : boundary

  const base = typeof root === 'string' ? root : root.resolved

  if (!inside(base, directory)) return writePath(root, directory, user)

  let current = base
  let physical = base

  for (const component of [
    '',
    ...relative(base, directory).split(sep).filter(Boolean),
  ]) {
    current = join(current, component)
    physical = writePath(root, current, user)
    const entry = statForRead(physical, 'directory')

    if (entry && !entry.isDirectory()) {
      const shown = escapeHidden(label(context, current))

      throw new AtlasError(
        'import-directory-required',
        `Expected a directory at ${shown}.`,
        {
          next: [
            'Move the file aside, then repeat the import with the same options.',
          ],
        },
      )
    }
  }

  return physical
}

function projectSources(
  context: ProjectContext,
  base: string,
  root: boolean,
): ReadableSource[] {
  const dotClaude = join(base, '.claude')
  importDirectory(context, dotClaude)

  const sources: Source[] = [
    { path: join(base, 'AGENTS.md'), name: 'agents', format: 'markdown' },
  ]

  for (const path of claudeFiles(context, base)) {
    if (isProjectClaudeBridge(path, base)) continue

    const nested = dirname(path) === dotClaude

    sources.push({
      path,
      name: nested ? 'claude-local' : 'claude',
      format: nested ? 'claude-nested' : 'claude',
    })
  }

  sources.push(
    {
      path: join(base, '.github', 'copilot-instructions.md'),
      name: 'copilot',
      format: 'markdown',
    },
    ...cursorSources(context, join(base, '.cursor', 'rules')),
  )

  if (root)
    sources.push({
      path: join(context.directory, 'AGENTS.md'),
      name: 'legacy-agents',
      format: 'markdown',
    })

  return sources.map((source) => {
    importDirectory(context, dirname(source.path))

    return { ...source, readable: writePath(context.root, source.path, false) }
  })
}

function isProjectClaudeBridge(path: string, base: string): boolean {
  try {
    return isClaudeBridgeLink(path, base)
  } catch (error) {
    if (!isUnresolvable(error)) throw error

    // The project route check names links Atlas cannot follow.
    return false
  }
}

function personalSources(context: ProjectContext): ReadableSource[] {
  const { root, homeOverride } = context
  const sources: ReadableSource[] = []

  for (const host of hosts) {
    const { id } = host

    const boundary =
      id === 'codex' || id === 'copilot'
        ? overrideBoundary(context, id)
        : undefined

    if (id === 'codex')
      importDirectory(context, codexHome(root, homeOverride), boundary)

    const path = userInstruction(host, root, homeOverride)

    if (path === undefined) continue

    importDirectory(context, dirname(path), boundary)

    sources.push({
      path,
      name: id,
      format: 'markdown',
      readable: hostDestination(context, path, boundary),
    })
  }

  return sources
}

function cursorSources(
  context: ProjectContext,
  directory: string,
  prefix = '',
): Source[] {
  const path = importDirectory(context, directory)
  const found: Source[] = []

  for (const name of readStateDirectory(path)?.sort() ?? []) {
    const entry = join(path, name)
    const info = statForRead(entry)

    if (info?.isSymbolicLink()) writePath(context.root, entry, false)

    if (info?.isDirectory()) {
      found.push(...cursorSources(context, entry, prefix + name + '-'))
      continue
    }

    const extension = /\.(?:mdc|md)$/i.exec(name)?.[0]

    if (extension) {
      const stem = (prefix + name.slice(0, -extension.length))
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')

      found.push({
        path: entry,
        name: 'cursor-' + stem,
        format: 'cursor',
      })
    }
  }

  return found
}
