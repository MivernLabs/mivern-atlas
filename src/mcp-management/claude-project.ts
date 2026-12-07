import { type HostEntries } from './driver.ts'
import { replaceJsonMcpEntry } from './json-config.ts'

export function replaceClaudeProjectEntry({
  root,
  file,
  name,
  value,
  installedSha256,
  signal,
}: {
  readonly root: string
  readonly file: string
  readonly name: string
  readonly value: HostEntries
  readonly installedSha256: string
  readonly signal: AbortSignal
}): void {
  replaceJsonMcpEntry({
    base: root,
    user: false,
    file,
    name,
    value,
    installedSha256,
    signal,
    format: 'JSON',
    preserveMembers: false,
    rejectDuplicates: false,
  })
}
