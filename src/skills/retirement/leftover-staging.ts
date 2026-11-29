import { join, dirname, relative } from 'node:path'
import { readdirSync } from 'node:fs'
import { mark } from '../../output/index.ts'
import { type Diagnostic } from '../../project/index.ts'
import { type PathValue, leadsThroughLink } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import {
  type JournalKind,
  stagingPrefix,
  legacyStagingPrefix,
} from '../transactions.ts'
import { deleteAdvice } from '../kept-copy.ts'
import {
  linkedStagingAdvice,
  unprovenStaging,
  unprovenStagingAdvice,
} from '../removal/index.ts'
import { hostFolder } from './leftovers.ts'

// Staging folders in the host skill folders and the folders above them. A
// staging folder that a journal names waits for that journal's recovery,
// unless it came with a copied project or profile, which sync drops.
export function leftoverStaging(
  root: PathValue,
  scope: SkillScope,
  bases: string[],
  records: {
    journaled: ReadonlySet<string>
    copied: ReadonlyMap<string, JournalKind>
  },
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

  const journaled = (path: string) =>
    records.journaled.has(path) || records.copied.has(path)

  for (const [folder, found] of views) {
    // The spelling a journal recorded decides, and a folder that only a
    // linked host folder reaches counts as reached through a link, which
    // may lead to a folder of the user's, so it gets no delete command, as
    // in sync.
    const view =
      found.find(({ recorded }) => journaled(recorded)) ??
      found.find(({ linked }) => !linked) ??
      found[0]!

    const { requested, recorded, linked } = view
    const kind = records.copied.get(recorded) ?? records.copied.get(folder)
    const unproven = linked ? 'linked' : unprovenStaging(folder)

    const advice = linked
      ? linkedStagingAdvice
      : (unprovenStagingAdvice(folder) ?? deleteAdvice(root, scope, folder))

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(requested),
      message:
        records.journaled.has(recorded) || records.journaled.has(folder)
          ? [
              'Skill staging directory belongs to a recorded transaction. Run ',
              mark('command', 'atlas sync'),
              ' to recover it.',
            ]
          : kind !== undefined
            ? [
                `Skill staging directory belongs to a recorded ${kind} that this machine did not start, as in a copied project or profile. `,
                mark('command', 'atlas sync'),
                ' drops the record and ',
                ...(unproven === 'empty'
                  ? ['removes this empty folder.']
                  : ['leaves this folder.', ...advice]),
              ]
            : [
                'Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.',
                ...advice,
              ],
    })
  }

  return diagnostics
}
