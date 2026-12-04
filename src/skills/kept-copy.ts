import { dirname, parse } from 'node:path'
import { mark, type OutputPart } from '../output/index.ts'
import {
  type PathValue,
  pathLinkStatus,
  stat,
  lineBreakReason,
} from '../files/index.ts'
import { deleteCommand } from '../git/index.ts'
import {
  type SkillPin,
  type SkillScope,
  type SkillSelection,
  matchingPin,
} from './state/index.ts'
import { sourceFolder, locateSource, isLocalRequest } from './sources.ts'
import { localPackFolder } from './load.ts'
import { selectionRoot } from './routes.ts'
import {
  type KnownSourceMatch,
  SourceFolders,
  deleteBreaksSource,
  knownSourceAt,
} from './source-holders.ts'
import { type UnpinnedSource, unpinnedSourceAt } from './unpinned-sources.ts'

// Atlas deletes only a copy it created here that still matches the install
// record and pin, has no selected readers and holds no selected or loaded
// source. It gives no delete command for a copy that is or holds a skill's
// source or a possible unpinned source. Atlas never runs git from the
// project, or from the folder that holds a personal copy.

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
  if (/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(path)) {
    const reason = path.endsWith('\n')
      ? lineBreakReason
      : 'Atlas prints no command for a path that holds a control character.'

    return lines(`${reason} Delete ${subject.name} with your file manager.`)
  }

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

// A copy path can name a replacement entry or lead through a new parent link.
export function copyPathDeleteAdvice(
  root: PathValue,
  scope: SkillScope,
  path: string,
): OutputPart[] | undefined {
  if (pathLinkStatus(dirname(path)) !== 'plain') return

  const entry = stat(path)

  if (entry?.isDirectory() || entry?.isSymbolicLink()) {
    return deleteAdvice(root, scope, path)
  }
}

const lines = (...text: OutputPart[]): OutputPart[] =>
  text.flatMap((line) => ['\n', line])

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

export type HeldSource =
  | { kind: 'unpinned'; sources: UnpinnedSource[] }
  | { kind: 'own'; reason: string }
  | { kind: 'selected'; match: KnownSourceMatch }

// Removal, retirement and recovery share the source protection check. None of
// these states get a delete command. Own names the skill's own source. Others
// holds the sources of the other skills the scope selects or the command
// loads. A possible unpinned source takes priority over known sources, and any
// definite match takes priority over an uncertain walk on own.
export function heldSource(
  place: string,
  own: string | undefined,
  others: SourceFolders,
): HeldSource | undefined {
  const unpinned = unpinnedSourceAt(place, others)

  if (unpinned.length > 0) {
    return { kind: 'unpinned', sources: unpinned }
  }

  const ownBreak =
    own !== undefined ? deleteBreaksSource(place, own) : undefined

  if (ownBreak === 'definite') {
    return {
      kind: 'own',
      reason: "it is the skill's source folder",
    }
  }

  const selected = knownSourceAt(place, others)

  if (selected?.definite) {
    return { kind: 'selected', match: selected }
  }

  if (ownBreak === 'uncertain') {
    return {
      kind: 'own',
      reason: "it may be the skill's source folder",
    }
  }

  if (selected !== undefined) {
    return { kind: 'selected', match: selected }
  }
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
  pins: Record<string, SkillPin>,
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
    const matching = matchingPin({ pins }, name, selection)
    const { request } = selection

    if (folder !== undefined) folders.add(folder, name)

    // A restored lock can pin an older folder than the one the selection
    // names, so Atlas keeps both.
    if (isLocalRequest(request)) {
      const local = locate(request.replace(/^\.\//, '') || '.')

      if (matching) {
        folders.add(local, name)
      } else {
        folders.regions.set(name, { folder: local, exact: true, older: folder })
      }
    }

    if (matching || isLocalRequest(request) || request.startsWith('https://'))
      continue

    try {
      const root = user ? selectionRoot(scope, selection) : scope.written
      const region = localPackFolder(root, request, user ? scope : undefined)

      if (region !== undefined) {
        folders.regions.set(name, { folder: region, older: folder })
      } else if (folder !== undefined) {
        folders.regions.set(name, { folder, exact: true })
      }
    } catch {
      folders.regions.set(name, {
        folder: parse(scope.resolved).root,
        unresolved: true,
      })
    }
  }

  return folders
}
