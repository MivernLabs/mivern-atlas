import { dirname } from 'node:path'
import { type PathValue } from '../files/index.ts'
import { deleteCommand } from '../git/index.ts'
import { type SkillScope } from './state/index.ts'

// Atlas deletes a skill copy only when this machine's install records show
// that it created that folder there, the folder is still the recorded one,
// its files match the pin, no remaining host reads it and it is not the
// skill's source folder. It keeps every other copy and gives the command
// that deletes it by hand. Atlas never runs git from the project, or from the
// folder that holds a personal copy.
export function deleteAdvice(
  root: PathValue,
  scope: SkillScope,
  path: string,
): string {
  const { command, note, link } = deleteCommand(path, {
    root: scope === 'project' ? root.resolved : dirname(path),
  })

  // A link leads to a folder Atlas never checked, so the command deletes
  // only the link.
  const what = link ? 'the link' : 'it'

  return ` To delete ${what}, run: ${command}${note ? `. ${note}` : ''}`
}

// Why Atlas keeps a copy that its install records do not show it created,
// or undefined when they do. record is this machine's install record for the
// copy's folder, and identity is the folder's identity now.
export function unprovenCopy(
  record: { adopted?: boolean; identity?: string } | undefined,
  identity: string | undefined,
): 'adopted' | 'unrecorded' | 'replaced' | undefined {
  if (record?.adopted) return 'adopted'
  if (record?.identity === undefined) return 'unrecorded'
  if (record.identity !== identity) return 'replaced'
}

export const unprovenReasons = {
  adopted: 'it existed before Atlas adopted it',
  unrecorded: 'this machine has no record that Atlas created it',
  replaced: 'it is not the folder this machine recorded',
} as const
