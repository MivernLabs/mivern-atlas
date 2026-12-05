import { stat } from './writes.ts'

export type FileChange = {
  readonly path: string
  readonly action: 'create' | 'change' | 'delete'
  readonly content?: {
    readonly before: string | Uint8Array | undefined
    readonly after: string | Uint8Array | undefined
    readonly linesBefore?: { readonly old: number; readonly new: number }
  }
}

export function fileChange(
  path: string,
  before: string | Uint8Array | undefined,
  after: string | Uint8Array | undefined,
): FileChange {
  const action =
    before === undefined ? 'create' : after === undefined ? 'delete' : 'change'

  return { path, action, content: { before, after } }
}

export function plannedWrite(path: string): FileChange {
  return { path, action: stat(path) ? 'change' : 'create' }
}

// Composes planned recovery and installation at the same path. A file
// created and deleted within sync is absent from the final result.
export function combineFileChanges(
  changes: readonly FileChange[],
): FileChange[] {
  const byPath = new Map<string, FileChange>()

  for (const change of changes) {
    const first = byPath.get(change.path)

    if (!first) {
      byPath.set(change.path, change)
      continue
    }

    if (first.action === 'create' && change.action === 'delete') {
      byPath.delete(change.path)
      continue
    }

    const action =
      change.action === 'delete'
        ? 'delete'
        : first.action === 'create'
          ? 'create'
          : 'change'

    const content =
      first.content && change.content
        ? {
            before: first.content.before,
            after: change.content.after,
            linesBefore: {
              old: first.content.linesBefore?.old ?? 0,
              new: change.content.linesBefore?.new ?? 0,
            },
          }
        : undefined

    byPath.set(change.path, {
      path: change.path,
      action,
      ...(content && { content }),
    })
  }

  return [...byPath.values()]
}
