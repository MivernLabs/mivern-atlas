import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isUnresolvable, stat } from '../files/index.ts'
import { type ExplainedDiagnostic } from './types.ts'

export type GuidanceReader = ReturnType<typeof guidanceReader>

export function guidanceReader(label: (path: string) => string): {
  diagnostics: ExplainedDiagnostic[]
  file: (path: string) => { bytes: number; physical: string } | undefined
  text: (path: string) => string | undefined
} {
  const seen = new Set<string>()

  const files = new Map<
    string,
    { bytes: number; physical: string } | undefined
  >()

  const reported: ExplainedDiagnostic[] = []

  function report(path: string, message: string): void {
    if (seen.has(path)) return

    const diagnostic = { path: label(path), message }

    seen.add(path)
    reported.push(diagnostic)
  }

  function lookupError(path: string, error: unknown): undefined {
    if (!isUnresolvable(error)) throw error

    report(path, 'Could not read the guidance file.')

    return undefined
  }

  function inspect(
    path: string,
  ): { bytes: number; physical: string } | undefined {
    try {
      const entry = statSync(path, { throwIfNoEntry: false })

      if (entry?.isFile()) {
        return { bytes: entry.size, physical: realpathSync(path) }
      }

      if (entry) {
        report(path, 'Expected a regular guidance file.')
      } else if (stat(path)?.isSymbolicLink()) {
        report(path, 'The guidance link has no target.')
      }

      return undefined
    } catch (error) {
      return lookupError(path, error)
    }
  }

  return {
    diagnostics: reported,
    file(path) {
      if (!files.has(path)) files.set(path, inspect(path))

      return files.get(path)
    },
    text(path) {
      try {
        return readFileSync(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'EISDIR') {
          report(path, 'Expected a regular guidance file.')

          return undefined
        }

        return lookupError(path, error)
      }
    },
  }
}
