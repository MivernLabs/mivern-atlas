import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  lineBreakReason,
  pathLinkStatus,
  portablePath,
} from '../files/index.ts'
import { moveCommand } from '../git/index.ts'
import { mark, type OutputPart } from '../output/index.ts'
import { type Tree, treeContent } from './transactions/index.ts'

export const previousCopyAdvice: OutputPart[] = [
  '\nThis folder may hold a skill copy. Atlas prints no command to delete this folder.',
]

export const reselectRestoredSkillAdvice: OutputPart[] = [
  '\nIf the skill is no longer selected, run ',
  mark('command', 'atlas skill add'),
  ' again with the original source and options after restoring it to clear the unselected copy warning in doctor.',
  '\nBefore re-adding an edited copy, move it outside the host skill folders and keep it as a backup. To install those edits, apply them to the skill source before you run the command. If you cannot change the source, keep the backup.',
]

// Whether path is a folder that no link leads to, at it or in a folder
// above it. An entry Atlas cannot read counts as none.
function unlinkedFolder(path: string): boolean {
  try {
    return (
      pathLinkStatus(path) === 'plain' &&
      lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true
    )
  } catch {
    return false
  }
}

// A copied staging folder can hold the only copy from before an interrupted
// install or removal. Restore advice needs the whole recorded tree at a
// path without links.
export function keptStagingAdvice(journal: {
  staging: string
  destination: string
  removal: boolean
  restorable: boolean
  // The copy's entries as the journal recorded them before it moved it.
  tree: Tree | undefined
  // Doctor's additional advice for a folder that another journal may need.
  protection?: OutputPart[] | undefined
}): OutputPart[] {
  const { staging, destination, removal, restorable, tree, protection } =
    journal

  const previous = join(staging, 'previous')

  const content =
    restorable && unlinkedFolder(staging)
      ? previousContent(previous, tree)
      : 'absent'

  if (content === 'absent') {
    return protection ?? ['\nAtlas prints no delete command for it.']
  }

  if (content === 'unreadable') {
    return (
      protection ?? [
        '\nAtlas cannot read what it holds, so Atlas gives no command that deletes it.',
      ]
    )
  }

  if (content === 'none') return protection ?? previousCopyAdvice

  const copy = mark('path', portablePath(destination))

  if (content === 'part') {
    return [
      '\nIts "previous" folder may hold part of the skill copy that was at ',
      copy,
      '. Atlas prints no command to move it back or delete the staging folder.',
      ...(protection ?? []),
    ]
  }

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
    ...reselectRestoredSkillAdvice,
    ...(protection ?? []),
  ]
}

function previousContent(
  previous: string,
  tree: Tree | undefined,
): ReturnType<typeof treeContent> | 'absent' | 'unreadable' {
  try {
    if (!lstatSync(previous, { throwIfNoEntry: false })?.isDirectory()) {
      return 'absent'
    }

    if (pathLinkStatus(previous) !== 'plain') return 'unreadable'
    if (readdirSync(previous).length === 0) return 'absent'

    return treeContent(previous, tree)
  } catch {
    return 'unreadable'
  }
}
