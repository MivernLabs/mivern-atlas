import { join } from 'node:path'
import { AtlasError, errorMessage } from '../errors/index.ts'
import {
  atlasDirectory,
  createFile,
  readStateBytes,
  readStateDirectory,
  statForRead,
  writePath,
} from '../files/index.ts'
import {
  escapeHidden,
  importContent,
  type ImportFormat,
  type ImportLines,
} from '../guidance/index.ts'
import { hosts, type RegisteredHost } from '../hosts/index.ts'
import { type ProjectContext, label } from './context.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import {
  scopeDirectory,
  unknownScopeError,
  validateScopeSpelling,
} from './scopes/index.ts'

type Source = {
  path: string
  name: string
  format: ImportFormat
}

type Entry = {
  source: string
  destination: string
  lines: ImportLines[]
}

type ImportResult = {
  dryRun: boolean
  files: Entry[]
  warnings: { source: string; message: string }[]
}

export function importRules(
  context: ProjectContext,
  { folder, dryRun }: { folder: string | undefined; dryRun: boolean },
): ImportResult {
  const state = atlasDirectory(context.root)

  const base =
    folder === undefined ? context.root : importScope(context, folder)

  const directory =
    folder === undefined ? join(state, 'rules') : join(state, 'scopes', folder)

  const sources =
    context.scope === 'user'
      ? personalSources(base)
      : projectSources(context, base, folder)

  const planned = new Map<string, { entry: Entry; text: string }>()
  const warnings: ImportResult['warnings'] = []

  for (const { path, name, format } of sources) {
    const source = label(context, path)

    const bytes = readStateBytes(
      writePath(context.root, path, false),
      escapeHidden(source),
    )

    if (bytes === undefined) continue

    const { text, lines, warning } = importContent(
      bytes,
      escapeHidden(source),
      format,
    )

    if (warning) warnings.push({ source, message: warning })
    if (!text) continue

    const pathToRule = join(directory, `imported-${name}.md`)
    const destination = label(context, pathToRule)
    const previous = planned.get(pathToRule)

    if (previous)
      throw new AtlasError(
        'import-source-collision',
        `${escapeHidden(source)} and ${escapeHidden(previous.entry.source)} both map to ${escapeHidden(destination)}.`,
        {
          next: [
            'Rename one source rule, then repeat the import with the same options.',
          ],
        },
      )

    if (statForRead(writePath(context.root, pathToRule, false)))
      throw destinationExists(destination)

    planned.set(pathToRule, { entry: { source, destination, lines }, text })
  }

  const files: Entry[] = []

  for (const [path, { entry, text }] of planned) {
    if (!dryRun) {
      try {
        if (!createFile(writePath(context.root, path, false), text))
          throw destinationExists(entry.destination)
      } catch (error) {
        if (files.length === 0) throw error

        throw new AtlasError('import-incomplete', errorMessage(error), {
          next: [
            ['Review the rule files Atlas already created before retrying:'],
            ...files.map(({ destination }) => escapeHidden(destination)),
            ['Move those rules aside to retry the full import.'],
          ],
        })
      }
    }

    files.push(entry)
  }

  return { dryRun, files, warnings }
}

function destinationExists(destination: string): AtlasError {
  return new AtlasError(
    'import-destination-exists',
    `${escapeHidden(destination)} already exists.`,
    {
      next: [
        'Move the existing rule aside, then repeat the import with the same options.',
      ],
    },
  )
}

function importScope(context: ProjectContext, folder: string): string {
  const manifest = readManifest(context, manifestLocation(context))
  const configured = Object.keys(manifest.scopes ?? {})

  validateScopeSpelling(folder, configured)

  if (!configured.includes(folder)) throw unknownScopeError(folder, configured)

  return scopeDirectory(context, folder, configured)
}

function projectSources(
  context: ProjectContext,
  base: string,
  folder: string | undefined,
): Source[] {
  return [
    { path: join(base, 'AGENTS.md'), name: 'agents', format: 'markdown' },
    { path: join(base, 'CLAUDE.md'), name: 'claude', format: 'claude' },
    {
      path: join(base, '.claude', 'CLAUDE.md'),
      name: 'claude-local',
      format: 'claude-nested',
    },
    {
      path: join(base, '.github', 'copilot-instructions.md'),
      name: 'copilot',
      format: 'markdown',
    },
    ...cursorSources(context, join(base, '.cursor', 'rules')),
    ...(folder === undefined
      ? [
          {
            path: join(context.directory, 'AGENTS.md'),
            name: 'legacy-agents',
            format: 'markdown' as const,
          },
        ]
      : []),
  ]
}

function personalSources(home: string): Source[] {
  return (hosts as readonly RegisteredHost[]).flatMap(
    ({ id, userInstruction }) =>
      userInstruction === undefined
        ? []
        : [
            {
              path: join(home, userInstruction),
              name: id,
              format: 'markdown',
            },
          ],
  )
}

function cursorSources(
  context: ProjectContext,
  directory: string,
  prefix = '',
): Source[] {
  const path = writePath(context.root, directory, false)
  const found: Source[] = []

  for (const name of readStateDirectory(path)?.sort() ?? []) {
    const entry = join(path, name)
    const info = statForRead(entry)

    if (info?.isDirectory()) {
      found.push(...cursorSources(context, entry, prefix + name + '-'))
      continue
    }

    const extension = /\.(?:mdc|md)$/.exec(name)?.[0]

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
