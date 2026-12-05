import { AtlasError, errorMessage } from '../../errors/index.ts'
import { visibleTerminalText } from '../../terminal/index.ts'
import { escapeHidden, type ImportLines } from '../../guidance/index.ts'

export type ImportEntry = {
  source: string
  aliases?: string[]
  destination: string
  lines: ImportLines[]
}

export type PlannedImport = {
  filename: string
  entry: ImportEntry
  text: string
}

export function publishImportRules(
  rules: readonly PlannedImport[],
  create: (filename: string, text: string) => boolean,
): ImportEntry[] {
  const files: ImportEntry[] = []

  for (const { filename, entry, text } of rules) {
    try {
      if (!create(filename, text)) throw destinationExists(entry.destination)
    } catch (error) {
      if (files.length === 0) throw error

      const incomplete = new AtlasError(
        'import-incomplete',
        errorMessage(error),
        {
          next: [
            ['Review the rule files Atlas already created before retrying:'],
            ...files.map(({ destination }) =>
              escapeHidden(visibleTerminalText(destination)),
            ),
            ['Move those rules aside to retry the full import.'],
          ],
        },
      )

      incomplete.cause = error
      throw incomplete
    }

    files.push(entry)
  }

  return files
}

export function destinationExists(destination: string): AtlasError {
  return new AtlasError(
    'import-destination-exists',
    `${escapeHidden(visibleTerminalText(destination))} already exists.`,
    {
      next: [
        'Move the existing rule aside, then repeat the import with the same options.',
      ],
    },
  )
}
