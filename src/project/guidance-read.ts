import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { inside, isUnresolvable, stat } from '../files/index.ts'

export type GuidanceReader = ReturnType<typeof guidanceReader>

export type GuidanceDiagnostic = {
  readonly path: string
  readonly message: string
}

export type CodexFile =
  | { readonly kind: 'file'; readonly path: string; readonly bytes: number }
  | { readonly kind: 'unreadable' }

type GuidanceEntry = { bytes: number; physical: string }

export function guidanceReader(label: (path: string) => string): {
  diagnostics: GuidanceDiagnostic[]
  readonly codexUnavailable: boolean
  report: (path: string, message: string) => void
  file: (path: string) => GuidanceEntry | undefined
  inheritedFile: (path: string, directory: string) => GuidanceEntry | undefined
  codexFile: (path: string, directory?: string) => CodexFile | undefined
  text: (path: string) => string | undefined
} {
  const seen = new Set<string>()
  const unreadable = new Set<string>()
  const files = new Map<string, GuidanceEntry | undefined>()
  const reported: GuidanceDiagnostic[] = []
  let codexUnavailable = false

  function report(path: string, message: string): void {
    const key = path + '\0' + message

    if (seen.has(key)) return

    seen.add(key)
    reported.push({ path: label(path), message })
  }

  function lookupError(path: string, error: unknown): undefined {
    if (!isUnresolvable(error)) throw error

    unreadable.add(path)
    report(path, 'Atlas could not read the guidance file.')

    return undefined
  }

  function inspect(path: string): GuidanceEntry | undefined {
    try {
      const entry = statSync(path, { throwIfNoEntry: false })

      if (entry?.isFile())
        return { bytes: entry.size, physical: realpathSync(path) }

      if (entry) report(path, 'Expected a regular guidance file.')
      else if (stat(path)?.isSymbolicLink())
        report(path, 'The guidance link has no target.')

      return undefined
    } catch (error) {
      return lookupError(path, error)
    }
  }

  function file(path: string): GuidanceEntry | undefined {
    if (!files.has(path)) files.set(path, inspect(path))

    return files.get(path)
  }

  function inheritedFile(
    path: string,
    directory: string,
  ): GuidanceEntry | undefined {
    try {
      const folder = dirname(path)

      // Check an intermediate link before inspecting an entry behind it.
      let parentPath = directory

      for (const component of relative(directory, folder)
        .split(sep)
        .filter(Boolean)) {
        parentPath = join(parentPath, component)
        const parent = stat(parentPath)

        if (!parent) return undefined

        if (parent.isSymbolicLink()) {
          report(path, 'The guidance link points to another folder.')

          return undefined
        }
      }

      if (!stat(path)) return undefined

      let physical: string

      try {
        physical = realpathSync(path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error

        report(path, 'The guidance link has no target.')

        return undefined
      }

      const destination = dirname(physical)
      // realpath returns the disk's spelling on case-insensitive macOS volumes.
      const allowed = [realpathSync(folder), realpathSync(directory)]

      if (
        !allowed.some(
          (base) => inside(base, destination) && inside(destination, base),
        )
      ) {
        report(path, 'The guidance link points to another folder.')

        return undefined
      }

      const entry = inspect(path)

      if (entry) accessSync(physical, constants.R_OK)

      return entry
    } catch (error) {
      return lookupError(path, error)
    }
  }

  function text(path: string, physical = path): string | undefined {
    try {
      return readFileSync(physical, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'EISDIR') {
        report(path, 'Expected a regular guidance file.')

        return undefined
      }

      return lookupError(path, error)
    }
  }

  return {
    diagnostics: reported,
    get codexUnavailable() {
      return codexUnavailable
    },
    report,
    file,
    inheritedFile,
    text,
    codexFile(path, directory) {
      const entry =
        directory === undefined ? file(path) : inheritedFile(path, directory)

      if (entry) {
        const content = text(path, entry.physical)

        if (content !== undefined)
          return {
            kind: 'file',
            path,
            bytes: /\P{White_Space}/u.test(content) ? entry.bytes : 0,
          }
      }

      if (!unreadable.has(path)) return undefined

      codexUnavailable = true

      report(
        path,
        'Codex loads no project instructions when it cannot read a selected file.',
      )

      return { kind: 'unreadable' }
    },
  }
}
