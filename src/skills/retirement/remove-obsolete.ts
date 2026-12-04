import { join } from 'node:path'
import {
  mark,
  toned,
  type CommandScope,
  type OutputLine,
} from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  fileIdentity,
  tryPhysicalPath,
} from '../../files/index.ts'
import { statOptionalSkillPath } from '../link-limits.ts'
import { checkSkillRoute } from '../routes.ts'
import { checkObsolete, pinnedFiles } from '../ownership.ts'
import { editedMarkerNotice } from '../marker-messages.ts'
import { marker } from '../resources.ts'
import { copyPathDeleteAdvice } from '../kept-copy.ts'
import { type InstallPlan } from '../install/index.ts'
import {
  journalRemoval,
  applyRemoval,
  removalMessage,
} from '../removal/index.ts'
import { type ObsoleteCopy, unverifiedCopyReason } from './retire.ts'
import { changedRouteLocation } from './changed-route.ts'
import {
  retiredEntryMessage,
  unreadableRetiredFolder,
} from './retired-entry.ts'

function physical(path: string) {
  return tryPhysicalPath(path) ?? path
}

function holdsOtherSource(copy: ObsoleteCopy): boolean {
  return copy.held?.kind === 'unpinned' || copy.held?.kind === 'selected'
}

export function obsoleteMessage(
  copy: ObsoleteCopy,
  dryRun: boolean,
): OutputLine {
  const destination = copy.advicePath ?? copy.destination
  const path = mark('path', portablePath(destination))
  const advice = copy.advice ?? []
  const markerIssue = copy.markerIssue ? [' ', copy.markerIssue] : []

  if (copy.nonFolder || copy.folderIssue) {
    return toned('warning', [
      ...retiredEntryMessage(copy, dryRun ? 'preview' : 'past'),
      ...(copy.folderIssue === 'unreadable'
        ? [' ', unreadableRetiredFolder]
        : []),
      ...advice,
    ])
  }

  if (holdsOtherSource(copy)) {
    return toned('warning', [
      dryRun ? 'Would leave skill copy at ' : 'Left skill copy at ',
      path,
      '.',
      ...advice,
    ])
  }

  if (copy.changedRoute && copy.skip) {
    const location = changedRouteLocation(copy.changedRoute)

    return toned('warning', [
      dryRun ? 'Would drop' : 'Dropped',
      ` the skill install record because ${copy.skip}.`,
      ...(location.length > 0 ? [' ', ...location] : []),
      ...advice,
    ])
  }

  if (copy.skip) {
    return toned('warning', [
      'Left recorded skill copy at ',
      path,
      ` because ${copy.skip}.`,
      ...markerIssue,
      ...advice,
    ])
  }

  if (copy.editedMarker) {
    return toned('warning', [
      editedMarkerNotice(join(destination, marker), dryRun),
      ...advice,
    ])
  }

  if (!copy.removable) {
    return toned('warning', [
      'Left obsolete skill copy at ',
      path,
      ` because ${unverifiedCopyReason}.`,
      ...markerIssue,
      ...(copy.backupBeforeDelete ? [' Back it up before you delete it.'] : []),
      ...advice,
    ])
  }

  return toned('success', [
    dryRun
      ? 'Would remove obsolete skill copy at '
      : 'Removed obsolete skill copy at ',
    path,
    '.',
  ])
}

// Retires the copies a plan no longer uses. Each removable copy gets a
// removal journal before Atlas moves it, as skill remove does, so the next
// sync finishes a retirement that stopped partway with the same checks.
// afterRemove lets tests interrupt the deletion.
export function removeObsolete(
  root: PathValue,
  command: CommandScope,
  plan: Pick<
    InstallPlan,
    'items' | 'obsolete' | 'legacySource' | 'catalogRoot' | 'sources'
  >,
  afterRemove?: (file: string) => void,
): OutputLine[] {
  const { scope } = command

  for (const item of plan.items) checkSkillRoute(root, scope, item)

  const home = scope === 'user' ? root : undefined

  // The copies this plan installs, the folders selectedReaders gives for
  // recovery. Atlas resolves them again right before it deletes a copy.
  const readers = () =>
    new Set(plan.items.map(({ destination }) => physical(destination)))

  return plan.obsolete.flatMap((copy) => {
    if (copy.skip || copy.nonFolder || holdsOtherSource(copy))
      return [obsoleteMessage(copy, false)]

    checkSkillRoute(root, scope, copy)

    if (!statOptionalSkillPath(copy.destination)) return []

    if (!copy.removable) return [obsoleteMessage(copy, false)]

    const sameFolder = () =>
      copy.identity !== undefined &&
      copy.identity === fileIdentity(copy.destination)

    const owned = () =>
      sameFolder() &&
      checkObsolete(copy.destination, copy.pin!, home, { ...plan, root })

    if (!owned()) {
      const advice = copyPathDeleteAdvice(root, scope, copy.destination)

      return [obsoleteMessage({ ...copy, removable: false, advice }, false)]
    }

    const { source, revision, sha256, cache } = copy.pin!

    const journal = journalRemoval({
      root,
      scope,
      name: copy.name,
      route: copy,
      ownership: {
        source,
        revision,
        sha256,
        cache,
        legacySource: plan.legacySource,
        catalogRoot: plan.catalogRoot,
      },
      owned,
      pinned: pinnedFiles(root, copy.pin),
    })

    // Recovery's checks run again right before Atlas moves the copy,
    // including the source folders of the other skills.
    const step = applyRemoval(root, command, journal, {
      readers,
      loading: plan.sources,
      afterRemove,
    })

    if (step.action === 'restore-source') {
      return [removalMessage(journal, step, false, command.flags)]
    }

    if (step.action !== 'keep') return [obsoleteMessage(copy, false)]

    return [
      toned('warning', [
        'Left obsolete skill copy at ',
        mark('path', portablePath(copy.destination)),
        `${step.reason === undefined ? '.' : ` because ${step.reason}.`}`,
        ...(step.advice ?? []),
      ]),
    ]
  })
}
