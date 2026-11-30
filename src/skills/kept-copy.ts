import { dirname, join, parse } from 'node:path'
import { lstatSync } from 'node:fs'
import { mark, type OutputPart } from '../output/index.ts'
import {
  type PathValue,
  inside,
  lineBreakReason,
  physicalPath,
  portablePath,
  tryPhysicalPath,
} from '../files/index.ts'
import { deleteCommand, moveCommand } from '../git/index.ts'
import { type Tree, treeContent } from './transaction-tree.ts'
import { type SkillScope, type SkillSelection } from './state/index.ts'
import { sourceFolder, locateSource, isLocalRequest } from './sources.ts'
import { localPackFolder } from './load.ts'
import { selectionRoot } from './routes.ts'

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
  subject: { name: string; Name: string; folder: string } = {
    name: 'it',
    Name: 'It',
    folder: 'the folder',
  },
): OutputPart[] {
  const found = deleteCommand(path, {
    root: scope === 'project' ? root.resolved : dirname(path),
  })

  switch (found.kind) {
    case 'folder':
      return lines(
        `To delete ${subject.name}, run:`,
        mark('command', `  ${found.command}`),
        ...(found.note ? [found.note] : []),
      )
    // A link leads to a folder Atlas never checked, so the command deletes
    // only the link.
    case 'link':
      return lines(
        'To delete the link, run:',
        mark('command', `  ${found.command}`),
      )
    case 'links':
      return lines(
        ...(subject.name === 'it'
          ? [
              'Windows PowerShell 5.1 can delete the files a link points to, so first delete the links in it:',
            ]
          : [
              'Windows PowerShell 5.1 can delete the files a link points to.',
              `Delete the links in ${subject.name} first:`,
            ]),
        ...found.commands.map((command) => mark('command', `  ${command}`)),
        `Then delete ${subject.folder}.`,
      )
    case 'unsearched':
      return lines(
        `${subject.Name} holds too many entries for Atlas to check for links, and Windows PowerShell 5.1 can delete the files a link points to. So Atlas gives no command that deletes it.`,
        'Delete the links in it first, then delete the folder.',
      )
    // Command substitution drops a trailing newline, so a command for such a
    // path would name another folder.
    case 'unprintable':
      return lines(
        `${lineBreakReason} Delete ${subject.name} with your file manager.`,
      )
  }
}

const lines = (...text: OutputPart[]): OutputPart[] =>
  text.flatMap((line) => ['\n', line])

// Whether path is a folder that no link leads to, at it or in a folder
// above it. An entry Atlas cannot read counts as none.
function unlinkedFolder(path: string): boolean {
  try {
    return (
      lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true &&
      physicalPath(path) === path
    )
  } catch {
    return false
  }
}

// The advice for a staging folder that Atlas leaves because it cannot show
// that it created it. Its previous folder can hold the skill copy that was
// at destination before an interrupted install or removal, so the advice
// says how to move that copy back before it says how to delete the staging
// folder. A removal can stop after it deleted part of that copy. restorable
// is false for a journal that never moved the copy.
// Atlas gives restore advice only when the staging folder and its previous
// folder are folders whose physical paths equal the paths the journal
// names, so no link along either path leads elsewhere, and Atlas never names
// a folder of the user's. The previous folder must also hold exactly the
// entries that the journal recorded for the copy, with the same content, so
// a folder that replaced it is not taken for the copy. When it holds only
// part of them, the advice says so and gives no command that moves it.
// Anything else gets the delete advice alone.
export function keptStagingAdvice(
  root: PathValue,
  scope: SkillScope,
  journal: {
    staging: string
    destination: string
    removal: boolean
    restorable: boolean
    // The copy's entries as the journal recorded them before it moved it.
    tree: Tree | undefined
    // The advice in place of the delete command, for a folder that stays.
    deletion?: OutputPart[] | undefined
  },
): OutputPart[] {
  const { staging, destination, removal, restorable, tree, deletion } = journal
  const previous = join(staging, 'previous')

  const content =
    restorable && unlinkedFolder(staging) && unlinkedFolder(previous)
      ? treeContent(previous, tree)
      : 'none'

  if (content === 'none') return deletion ?? deleteAdvice(root, scope, staging)

  const copy = mark('path', portablePath(destination))

  const subject = {
    name: 'the staging folder',
    Name: 'The staging folder',
    folder: 'the staging folder',
  }

  const remove = deletion ?? deleteAdvice(root, scope, staging, subject)

  // Part of a copy is no copy to put back, so Atlas prints no command that
  // moves it.
  if (content === 'part')
    return [
      '\nIts "previous" folder may hold part of the skill copy that was at ',
      copy,
      ', so Atlas prints no command that moves it back.',
      ...remove,
    ]

  // The same sync can install the skill at destination after it prints
  // this, so the advice always says to move a folder there aside first.
  const command = moveCommand(previous, destination)

  const restore = command
    ? [
        '\nMove any folder at ',
        copy,
        ' aside first. To restore the copy, run:\n',
        mark('command', `  ${command}`),
      ]
    : [
        `\n${lineBreakReason} Move any folder at `,
        copy,
        ' aside first. Then move the copy back to ',
        copy,
        ' with your file manager.',
      ]

  return [
    '\nIts "previous" folder holds the skill copy that was at ',
    copy,
    ` before the interrupted ${removal ? 'removal' : 'install'}.`,
    ...restore,
    ...remove,
  ]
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

// The source folders of the skills a scope selects or a command loads.
// regions holds, for each selected skill whose source folder Atlas cannot
// find, a folder that its source may lie in. A copy that overlaps a region
// may hold that source, so Atlas keeps it.
export class SourceFolders extends Set<string> {
  readonly regions = new Map<string, string>()

  // Records the source folder that a command loaded for the skill name.
  found(name: string, folder: string | undefined): void {
    this.regions.delete(name)

    if (folder !== undefined) this.add(folder)
  }
}

// Why Atlas keeps a copy that overlaps the folder a selected skill without
// a pin may read from. Sync learns that skill's source folder only once it
// loads the skill.
export const unpinnedSourceReason =
  'it may hold the source folder of another selected skill that the lock does not pin'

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

  const regions = others instanceof SourceFolders ? others.regions : new Map()

  const overlaps = (region: string) =>
    holds(region) || inside(physical(region), physical(place))

  if ([...regions.values()].some(overlaps))
    return { reason: unpinnedSourceReason, advise: true }
}

// The local source folders of the skills a scope selects, other than
// except. A GitHub source and a bundled pack have none. Atlas reads them
// from the pins and from the selections, because the user can restore an
// older lock that lacks a pin or pins another folder. A local request names
// its folder. A sourced pack in a local catalog without a pin lies somewhere
// in its pack folder. When Atlas cannot read where a pack
// request leads, the region is the whole file system, so Atlas keeps every
// copy.
export function selectedSources(
  scope: PathValue,
  user: boolean,
  pins: Record<string, { source: string }>,
  selections: Record<string, SkillSelection>,
  except?: string,
): SourceFolders {
  const folders = new SourceFolders()

  const locate = (route: string) =>
    locateSource(scope.written, scope, user, route)

  for (const [name, selection] of Object.entries(selections)) {
    if (name === except) continue

    const pin = Object.hasOwn(pins, name) ? pins[name] : undefined
    const folder = pin && sourceFolder(pin.source, locate)
    const { request } = selection

    if (folder !== undefined) folders.add(folder)

    // A restored lock can pin an older folder than the one the selection
    // names, so Atlas keeps both.
    if (isLocalRequest(request))
      folders.add(locate(request.replace(/^\.\//, '') || '.'))

    if (pin || isLocalRequest(request) || request.startsWith('https://'))
      continue

    try {
      const root = user ? selectionRoot(scope, selection) : scope.written
      const region = localPackFolder(root, request, user ? scope : undefined)

      if (region !== undefined) folders.regions.set(name, region)
    } catch {
      folders.regions.set(name, parse(scope.resolved).root)
    }
  }

  return folders
}
