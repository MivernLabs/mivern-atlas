import { portablePath } from '../files/index.ts'
import { type RemovalStep } from './remove-finish.ts'
import { type RemovalJournal, emptyFolder } from './remove-copy.ts'
import { marker } from './resources.ts'

// Why recovery drops a journal that a copied project or profile carried.
export const copiedReason =
  'its staging folder is not the one this machine created, as in a copied project or profile'

// What recovery and skill remove say about a journaled removal.
export function removalMessage(
  { route, staging, advice }: RemovalJournal & { advice?: string },
  step: RemovalStep,
  dryRun: boolean,
): string {
  const copy = portablePath(route.destination)

  if (step.action === 'discard')
    return discardMessage(
      `the record of an interrupted removal that had not started at ${copy}`,
      { staging, advice },
      dryRun,
    )

  if (step.action === 'disown')
    return discardMessage(
      `the record of an interrupted removal of skill copy at ${copy} because ${copiedReason}`,
      { staging, advice: step.advice },
      dryRun,
    )

  if (step.action === 'keep') {
    const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${copy} from an interrupted removal because ${step.reason}.`

    const unmarked = step.unmark
      ? ` ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
      : ''

    return `${kept}${unmarked}${step.advice ?? ''}`
  }

  if (step.action === 'drop')
    return `${dryRun ? 'Would drop' : 'Dropped'} the record of an interrupted removal of skill copy at ${copy} because its staging folder is gone. ${dryRun ? 'Would leave' : 'Left'} the folder at that path as it is.`

  const finished = `${dryRun ? 'Would finish' : 'Finished'} interrupted removal of skill copy at ${copy}.`

  return step.leaves
    ? `${finished} ${dryRun ? 'Would leave' : 'Left'} what now sits at that path as it is.`
    : finished
}

// What recovery says when it drops a journal without a staging identity.
// advice is set when the folder at the staging path holds anything, so
// Atlas leaves it. An empty folder there is removed.
export function discardMessage(
  record: string,
  { staging, advice }: { staging: string; advice?: string },
  dryRun: boolean,
): string {
  const discarded = `${dryRun ? 'Would discard' : 'Discarded'} ${record}.`

  if (advice !== undefined)
    return `${discarded} ${dryRun ? 'Would leave' : 'Left'} the folder ${portablePath(staging)} because Atlas cannot show that it created it.${advice}`

  return emptyFolder(staging)
    ? `${discarded} ${dryRun ? 'Would remove' : 'Removed'} its empty staging folder.`
    : discarded
}
