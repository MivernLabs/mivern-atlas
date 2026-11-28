import { dirname } from 'node:path'
import { type PathValue, inside, tryPhysicalPath } from '../files/index.ts'
import { deleteCommand } from '../git/index.ts'
import { type SkillScope } from './state/index.ts'
import { sourceFolder, locateSource } from './sources.ts'

// Atlas deletes a skill copy only when this machine's install records show
// that it created that folder there, the folder is still the recorded one,
// its files match the pin, no remaining host reads it and it is not a source
// folder. It keeps every other copy and gives the command that deletes it by
// hand. Atlas never runs git from the project, or from the folder that holds
// a personal copy.
//
// The advice starts on a new line. Each command stands on its own line with
// nothing after it, so a user can paste the whole line into a shell, and
// each note takes a line of its own.
export function deleteAdvice(
  root: PathValue,
  scope: SkillScope,
  path: string,
): string {
  const found = deleteCommand(path, {
    root: scope === 'project' ? root.resolved : dirname(path),
  })

  const lines = (...text: string[]) => text.map((line) => `\n${line}`).join('')

  switch (found.kind) {
    case 'folder':
      return lines(
        'To delete it, run:',
        `  ${found.command}`,
        ...(found.note ? [found.note] : []),
      )
    // A link leads to a folder Atlas never checked, so the command deletes
    // only the link.
    case 'link':
      return lines('To delete the link, run:', `  ${found.command}`)
    case 'links':
      return lines(
        'Windows PowerShell 5.1 can delete the files a link points to, so first delete the links in it:',
        ...found.commands.map((command) => `  ${command}`),
        `Then run atlas doctor${scope === 'user' ? ' --scope user' : ''} again for the command that deletes the folder.`,
      )
    case 'unsearched':
      return lines(
        'It holds too many entries for Atlas to check for links, and Windows PowerShell 5.1 can delete the files a link points to. So Atlas gives no command that deletes it.',
        'Delete the links in it first, then delete the folder.',
      )
  }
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

// Why Atlas keeps a copy at place because it is or holds a source folder, or
// undefined when it holds none. Removal, retirement and recovery share this
// rule. own is the skill's own source folder, which Atlas keeps without a
// delete command. others holds the source folders of the other skills that
// the scope selects or the command loads. Deleting such a copy would delete
// that skill's source, so Atlas keeps it and gives the delete command.
export function heldSource(
  place: string,
  own: string | undefined,
  others: ReadonlySet<string>,
): { reason: string; advise: boolean } | undefined {
  const physical = (path: string) => tryPhysicalPath(path) ?? path
  const holds = (folder: string) => inside(physical(place), physical(folder))

  if (own !== undefined && holds(own))
    return { reason: "it is the skill's source folder", advise: false }

  if ([...others].some(holds))
    return {
      reason: 'it is or holds the source folder of another skill',
      advise: true,
    }
}

// The local source folders of the skills a scope selects, other than
// except. A GitHub source has none.
export function selectedSources(
  scope: PathValue,
  user: boolean,
  pins: Record<string, { source: string }>,
  selections: Record<string, unknown>,
  except?: string,
): Set<string> {
  const folders = new Set<string>()

  for (const name of Object.keys(selections)) {
    if (name === except) continue

    const pin = Object.hasOwn(pins, name) ? pins[name] : undefined

    const folder =
      pin &&
      sourceFolder(pin.source, (route) =>
        locateSource(scope.written, scope, user, route),
      )

    if (folder !== undefined) folders.add(folder)
  }

  return folders
}
