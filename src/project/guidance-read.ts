import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { isUnresolvable, stat } from '../files/index.ts'

export type GuidanceReader = ReturnType<typeof guidanceReader>

export type GuidanceDiagnostic = {
  readonly path: string
  readonly message: string
}

type GuidanceEntry = { bytes: number; physical: string }

export function guidanceReader(label: (path: string) => string): {
  diagnostics: GuidanceDiagnostic[]
  file: (path: string) => GuidanceEntry | undefined
  inheritedFile: (path: string, directory: string) => GuidanceEntry | undefined
  text: (path: string) => string | undefined
} {
  const seen = new Set<string>()

  const files = new Map<string, GuidanceEntry | undefined>()

  const reported: GuidanceDiagnostic[] = []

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

  function inspect(path: string): GuidanceEntry | undefined {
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
    inheritedFile(path, directory) {
      try {
        const folder = dirname(path)

        if (folder !== directory && !stat(folder)) return undefined

        // Check an intermediate link before inspecting an entry behind it.
        if (folder !== directory && realpathSync(folder) !== folder) {
          report(path, 'The guidance path leaves its parent folder.')

          return undefined
        }

        if (!stat(path)) return undefined

        const physical = realpathSync(path)

        if (dirname(physical) !== folder && dirname(physical) !== directory) {
          report(path, 'The guidance path leaves its parent folder.')

          return undefined
        }

        const file = inspect(path)

        if (file) accessSync(physical, constants.R_OK)

        return file
      } catch (error) {
        return lookupError(path, error)
      }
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
