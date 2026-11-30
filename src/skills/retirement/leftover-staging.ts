import { join, dirname, relative } from 'node:path'
import { readdirSync } from 'node:fs'
import { mark } from '../../output/index.ts'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  leadsThroughLink,
  tryPhysicalPath,
  stat,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { stagingPrefix, legacyStagingPrefix } from '../transactions.ts'
import { type JournalStaging } from '../journal-diagnostics.ts'
import { deleteAdvice } from '../kept-copy.ts'
import { droppedStaging } from '../dropped-staging.ts'
import {
  linkedStagingAdvice,
  unprovenStaging,
  unprovenStagingAdvice,
} from '../removal/index.ts'
import { hostFolder } from './leftovers.ts'
import {
  linkTarget,
  linkTargets,
  targetAdvice,
  targetDeletion,
} from './staging-targets.ts'

// Staging folders in the host skill folders and the folders above them. A
// staging folder that a journal names gets the advice of what sync does
// with that journal: it recovers it, stops on it, or drops it.
export function leftoverStaging(
  root: PathValue,
  scope: SkillScope,
  bases: string[],
  journals: ReadonlyMap<string, JournalStaging>,
  label: (file: string) => string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  const locations = [
    ...bases.map((base) => ({ base, prefix: stagingPrefix })),
    ...[...new Set(bases.map(dirname))].flatMap((base) => [
      { base, prefix: legacyStagingPrefix },
      { base, prefix: stagingPrefix },
    ]),
  ]

  // Each staging-named folder, keyed by its physical path, with every host
  // folder spelling that reaches it. Journals name staging folders by the
  // path they recorded, under the resolved root, and a linked host folder
  // can reach the same folder as another host folder. So doctor checks every
  // spelling before it calls a folder unrecorded.
  const views = new Map<
    string,
    { requested: string; recorded: string; linked: boolean }[]
  >()

  const scanned = new Set<string>()

  for (const { base: requested, prefix } of locations) {
    const key = JSON.stringify([requested, prefix])

    if (scanned.has(key)) continue

    scanned.add(key)
    const base = hostFolder(root, scope, requested)

    if (base === undefined) continue

    const recordedBase = join(root.resolved, relative(root.written, requested))
    const linked = leadsThroughLink(recordedBase)

    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue

      const folder = join(base, entry.name)

      const view = {
        requested: join(requested, entry.name),
        recorded: join(recordedBase, entry.name),
        linked,
      }

      const known = views.get(folder)

      if (!known) views.set(folder, [view])
      else if (!known.some(({ requested }) => requested === view.requested))
        known.push(view)
    }
  }

  const viewed = new Set(
    [...views.values()].flatMap((found) => found.map((view) => view.recorded)),
  )

  // A journal can name a staging folder under a host folder that doctor
  // does not scan, such as the folder of a deselected host, which a link
  // leads to a scanned folder. Doctor resolves the folders above that path,
  // so the spelling the journal recorded decides, as in sync. It never
  // resolves a link at the staging path itself, which may lead to a folder
  // of the user's.
  const unviewed: [string, JournalStaging][] = []

  for (const [recorded, journal] of journals) {
    if (viewed.has(recorded)) continue

    const found = realFolder(recorded)
      ? views.get(tryPhysicalPath(recorded) ?? recorded)
      : undefined

    if (found) {
      found.push({
        requested: join(root.written, relative(root.resolved, recorded)),
        recorded,
        linked: leadsThroughLink(dirname(recorded)),
      })
    } else if (journal.action !== 'recover') unviewed.push([recorded, journal])
  }

  const targets = linkTargets(root.resolved, journals.keys())

  // Sync drops such a journal and gives its own advice for whatever sits at
  // the staging path, such as the command that deletes only a link there, so
  // doctor gives the same advice. A folder there that another journal's
  // staging path leads to, or into, gets no delete command, as a scanned one.
  for (const [recorded, journal] of unviewed) {
    const target = realFolder(recorded)
      ? linkTarget(targets, tryPhysicalPath(recorded) ?? recorded)
      : undefined

    const { found, advice = [] } = droppedStaging(root, scope, {
      ...journal,
      staging: recorded,
      deletion: targetDeletion(target),
    })

    if (found === 'absent') continue

    // A path that leads through a link or that Atlas cannot read keeps
    // sync's advice, which names that reason, even when that path itself
    // counts among the folders that staging paths lead to.
    const shown = found === 'other' ? (targetAdvice(target) ?? advice) : advice

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(join(root.written, relative(root.resolved, recorded))),
      message: [
        droppedReason(journal),
        mark('command', 'atlas sync'),
        ' drops the record and ',
        ...(found === 'empty'
          ? ['removes this empty folder.']
          : ['leaves this folder.', ...shown]),
      ],
    })
  }

  for (const [folder, found] of views) {
    // The spelling a journal recorded decides, and a folder that only a
    // linked host folder reaches counts as reached through a link, which
    // may lead to a folder of the user's, so it gets no delete command, as
    // in sync.
    const view =
      found.find(({ recorded }) => journals.has(recorded)) ??
      found.find(({ linked }) => !linked) ??
      found[0]!

    const { requested, recorded, linked } = view
    const staging = journals.has(recorded) ? recorded : folder
    const journal = journals.get(staging)
    const target = linkTarget(targets, folder)

    // Sync drops such a journal with the advice of droppedStaging for the
    // staging path it recorded, which names a previous folder that holds the
    // copy, so doctor gives that advice too. Moving that previous folder out
    // leaves another journal's staging folder elsewhere in this folder in
    // place, so a folder that holds one keeps that advice and loses only its
    // delete command.
    const kept =
      journal !== undefined && journal.action !== 'recover' && !linked
        ? droppedStaging(root, scope, {
            ...journal,
            staging,
            deletion: targetDeletion(target),
          })
        : undefined

    const unproven = linked
      ? 'linked'
      : (kept?.found ?? unprovenStaging(folder))

    const advice = linked
      ? linkedStagingAdvice
      : (targetAdvice(target) ??
        kept?.advice ??
        targetDeletion(target) ??
        unprovenStagingAdvice(folder) ??
        deleteAdvice(root, scope, folder))

    const dropped = [
      mark('command', 'atlas sync'),
      ' drops the record and ',
      ...(unproven === 'empty'
        ? ['removes this empty folder.']
        : ['leaves this folder.', ...advice]),
    ]

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(requested),
      message:
        journal === undefined
          ? [
              'Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.',
              ...advice,
            ]
          : journal.action !== 'recover'
            ? [droppedReason(journal), ...dropped]
            : journal.stopped !== undefined
              ? [
                  `Skill staging directory belongs to a recorded ${journal.kind} that `,
                  mark('command', 'atlas sync'),
                  ` cannot recover yet. ${journal.stopped.message}`,
                ]
              : [
                  'Skill staging directory belongs to a recorded transaction. Run ',
                  mark('command', 'atlas sync'),
                  ' to recover it.',
                ],
    })
  }

  return diagnostics
}

// Why sync drops a journal, as the start of doctor's line.
function droppedReason({ kind, action }: JournalStaging): string {
  return action === 'copied'
    ? `Skill staging directory belongs to a recorded ${kind} that this machine did not start, as in a copied project or profile. `
    : `Skill staging directory belongs to a recorded ${kind} that stopped before it recorded this folder's identity. `
}

// Whether path is a folder and not a link, read without following a link.
function realFolder(path: string): boolean {
  try {
    return stat(path)?.isDirectory() === true
  } catch {
    return false
  }
}
