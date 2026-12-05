import { join } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  atlasDirectory,
  createFile,
  readStateBytes,
  statForRead,
} from '../files/index.ts'
import {
  escapeHidden,
  importContent,
  ruleDirectoryEntry,
} from '../guidance/index.ts'
import { visibleTerminalText } from '../terminal/index.ts'
import { type ProjectContext, label } from './context.ts'
import {
  type ImportEntry,
  type PlannedImport,
  destinationExists,
  publishImportRules,
} from './publish/index.ts'
import { importDirectory, importSources } from './import-sources.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import {
  scopeDirectory,
  unknownScopeError,
  validateScopeSpelling,
} from './scopes/index.ts'

type ImportResult = {
  dryRun: boolean
  files: ImportEntry[]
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

  const ruleDirectory = importRuleDirectory(context, directory)

  const sources = importSources(context, base, folder === undefined)
  const planned = new Map<string, PlannedImport>()
  const warnings: ImportResult['warnings'] = []

  for (const { path, name, format, readable, aliases } of sources) {
    const source = label(context, path)

    const shownSource = escapeHidden(visibleTerminalText(source))
    const bytes = readStateBytes(readable, shownSource)

    if (bytes === undefined) continue

    const {
      text,
      lines,
      warnings: sourceWarnings,
    } = importContent(bytes, shownSource, format)

    for (const message of sourceWarnings) warnings.push({ source, message })

    if (!text) continue

    const filename = `imported-${name}.md`
    const destination = label(context, join(directory, filename))
    const previous = planned.get(filename)

    if (previous)
      throw new AtlasError(
        'import-source-collision',
        `${shownSource} and ${escapeHidden(visibleTerminalText(previous.entry.source))} both map to ${escapeHidden(visibleTerminalText(destination))}.`,
        {
          next: [
            'Rename one source rule, then repeat the import with the same options.',
          ],
        },
      )

    if (statForRead(join(ruleDirectory, filename)))
      throw destinationExists(destination)

    planned.set(filename, {
      filename,
      entry: {
        source,
        destination,
        lines,
        ...(aliases.length && {
          aliases: aliases.map((alias) => label(context, alias)),
        }),
      },
      text,
    })
  }

  const rules = [...planned.values()]

  const files = dryRun
    ? rules.map(({ entry }) => entry)
    : publishImportRules(rules, (filename, text) =>
        createFile(
          join(importRuleDirectory(context, directory), filename),
          text,
        ),
      )

  return { dryRun, files, warnings }
}

function importRuleDirectory(
  context: ProjectContext,
  directory: string,
): string {
  const physical = importDirectory(context, directory)
  ruleDirectoryEntry(directory, label(context, directory))

  return physical
}

function importScope(context: ProjectContext, folder: string): string {
  const manifest = readManifest(context, manifestLocation(context))
  const configured = Object.keys(manifest.scopes ?? {})

  validateScopeSpelling(folder, configured)

  if (!configured.includes(folder)) throw unknownScopeError(folder, configured)

  return scopeDirectory(context, folder, configured)
}
