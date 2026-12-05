import {
  fileIdentity,
  fileChange,
  plannedWrite,
  type FileChange,
  type planStateIgnore,
} from '../files/index.ts'
import { type FileWrite } from './write-plan.ts'
import { type ScopeReceipts } from './scopes/index.ts'
import { planReceipt } from './publish/index.ts'

export function stateIgnoreChange(
  ignore: NonNullable<ReturnType<typeof planStateIgnore>>,
): FileChange {
  return fileChange(ignore.path, ignore.current, ignore.next)
}

export function previewGuidanceWrites(
  writes: FileWrite[],
  receipts: ScopeReceipts,
  receiptsPath: string,
): FileChange[] {
  const changes = writes.map(({ destination, current, value }) =>
    fileChange(destination, current, value),
  )

  if (
    writes.some(
      (write) =>
        write.folder !== undefined &&
        planReceipt(
          write,
          receipts,
          undefined,
          fileIdentity(write.destination),
        ),
    )
  )
    changes.push(plannedWrite(receiptsPath))

  return changes
}
