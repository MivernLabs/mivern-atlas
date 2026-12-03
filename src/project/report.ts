import { allHosts, type RegisteredHost, type Scope } from '../hosts/index.ts'
import { type PackGroups } from '../manifest/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'

export type ProjectCounts = { readonly packs: number; readonly hosts: number }

export function projectCounts(
  scope: Scope,
  { packs, scopes }: PackGroups<unknown>,
  hosts: readonly RegisteredHost[],
): ProjectCounts {
  return {
    packs:
      Object.keys(packs).length +
      Object.values(scopes ?? {}).reduce(
        (count, group) => count + Object.keys(group.packs).length,
        0,
      ),
    hosts:
      scope === 'project'
        ? allHosts.length
        : hosts.filter(({ userInstruction }) => userInstruction).length,
  }
}

export type ProjectReport = {
  readonly counts: ProjectCounts
  readonly lines: readonly OutputLine[]
  // Error lines when the command saved part of its work. These set exit code 1.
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
