import { join, dirname, relative } from 'node:path'
import { readdirSync } from 'node:fs'
import { mark } from '../../output/index.ts'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  leadsThroughLink,
  tryPhysicalPath,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { stagingPrefix, legacyStagingPrefix } from '../transactions.ts'
import { type JournalStaging } from '../journal-diagnostics.ts'
import { deleteAdvice } from '../kept-copy.ts'
import {
  linkedStagingAdvice,
  unprovenStaging,
  unprovenStagingAdvice,
} from '../removal/index.ts'
import { hostFolder } from './leftovers.ts'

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

  // A journal can name a staging folder under a host folder that doctor
  // does not scan, such as the folder of a deselected host, which a link
  // leads to a scanned folder. Doctor resolves that path as well, so the
  // spelling the journal recorded decides, as in sync.
  for (const recorded of journals.keys()) {
    const found = views.get(tryPhysicalPath(recorded) ?? recorded)

    if (!found || found.some((view) => view.recorded === recorded)) continue

    found.push({
      requested: join(root.written, relative(root.resolved, recorded)),
      recorded,
      linked: leadsThroughLink(dirname(recorded)),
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
    const journal = journals.get(recorded) ?? journals.get(folder)
    const unproven = linked ? 'linked' : unprovenStaging(folder)

    const advice = linked
      ? linkedStagingAdvice
      : (unprovenStagingAdvice(folder) ?? deleteAdvice(root, scope, folder))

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
          : journal.action === 'copied'
            ? [
                `Skill staging directory belongs to a recorded ${journal.kind} that this machine did not start, as in a copied project or profile. `,
                ...dropped,
              ]
            : journal.action === 'unstarted'
              ? [
                  `Skill staging directory belongs to a recorded ${journal.kind} that stopped before it recorded this folder's identity. `,
                  ...dropped,
                ]
              : journal.stopped !== undefined
                ? [
                    'Skill staging directory belongs to a recorded install that ',
                    mark('command', 'atlas sync'),
                    ` cannot recover yet. ${journal.stopped}`,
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
