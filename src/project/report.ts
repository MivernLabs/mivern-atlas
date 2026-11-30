import { mark, toned, type OutputLine } from '../output/index.ts'

export type ProjectCounts = { readonly packs: number; readonly hosts: number }

export type ProjectReport = {
  readonly counts: ProjectCounts
  readonly lines: readonly OutputLine[]
  // Error lines for a skill that failed while the run went on with guidance.
  // The command exits with 1 when they are present.
  readonly failure?: readonly OutputLine[]
}

export type FileResult = { readonly path: string; readonly changed: boolean }

export function fileResultLines(files: readonly FileResult[]): OutputLine[] {
  const width = files.reduce(
    (max, { path }) => Math.max(max, Bun.stringWidth(path)),
    0,
  )

  return files.map(({ path, changed }) =>
    toned(changed ? 'success' : 'info', [
      mark('path', path),
      ' '.repeat(width - Bun.stringWidth(path) + 2),
      mark('hint', changed ? 'updated' : 'unchanged'),
    ]),
  )
}
