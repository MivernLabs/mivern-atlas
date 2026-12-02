import { join, dirname, relative } from 'node:path'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  type DiskCase,
  tryPhysicalPath,
  stat,
  diskCase,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { recordId } from '../transactions.ts'
import {
  type JournalStaging,
  type UnreadableRecord,
  decidingJournal,
} from '../journal-records.ts'
import { deleteAdvice } from '../kept-copy.ts'
import { droppedStaging } from '../dropped-staging.ts'
import {
  linkedStagingAdvice,
  unprovenStaging,
  unprovenStagingAdvice,
} from '../removal/index.ts'
import { type HostFolders } from './host-folders.ts'
import {
  linkTarget,
  linkTargets,
  targetAdvice,
  targetDeletion,
} from './staging-targets.ts'
import {
  type StagingFolder,
  stagingFolders,
  throughLink,
} from './staging-views.ts'
import { folderCaseKey } from './staging-keys.ts'
import { previousAdvice } from './staging-contents.ts'
import {
  droppedMessage,
  matchedRecordAdvice,
  protectedRecordAdvice,
  stagingMessage,
} from './staging-message.ts'

// Staging folders in the host skill folders and the folders above them. A
// staging folder that a journal names gets the advice of what sync does
// with that journal: it recovers it, stops on it, or drops it. records holds
// the readable records by id, and unreadable holds the records that Atlas
// cannot read by id. syncStops tells whether any record in the scope stops
// sync. flags are the scope flags that the steps repeat. pathCase gives how
// a folder treats letter case. Tests pass it.
export function leftoverStaging(options: {
  root: PathValue
  scope: SkillScope
  bases: string[]
  folders: HostFolders
  journals: ReadonlyMap<string, JournalStaging>
  records: ReadonlyMap<string, JournalStaging>
  unreadable: ReadonlyMap<string, UnreadableRecord>
  syncStops: boolean
  flags: string | undefined
  label: (file: string) => string
  pathCase?: (folder: string) => DiskCase
}): Diagnostic[] {
  const {
    root,
    scope,
    bases,
    folders,
    journals,
    records,
    unreadable,
    label,
    syncStops,
    flags,
  } = options

  const diagnostics: Diagnostic[] = []

  // Journals record physical staging paths. On a disk that ignores case,
  // macOS spells such a path as the disk does and Windows keeps the
  // spelling Atlas gave, and doctor scans the spelling Atlas uses for host
  // folders. So doctor compares each name below the scope folder by the
  // case rule of the folder that holds that name. NTFS and Linux casefold
  // set that rule for each folder, so doctor reads the rule of each folder
  // along such a path below the scope folder, and only when a journal gives
  // it paths to compare.
  const key =
    journals.size === 0
      ? (path: string) => path
      : folderCaseKey(root.resolved, options.pathCase ?? diskCase)

  // The journal that decides the advice for each staging path, by its key.
  // Two journals can name one staging folder, in one spelling or two.
  const recordedJournals = new Map<
    string,
    { recorded: string; journal: JournalStaging }
  >()

  for (const [recorded, journal] of journals) {
    const known = recordedJournals.get(key(recorded))

    if (known && decidingJournal(known.journal, journal) === known.journal)
      continue

    recordedJournals.set(key(recorded), { recorded, journal })
  }

  const views = stagingFolders({ root, bases, folders, key })
  const viewed = new Set<string>()
  const viewedKeys = new Map<string, StagingFolder>()

  for (const each of views.values()) {
    for (const { recorded } of each.found) {
      viewed.add(recorded)
      viewedKeys.set(key(recorded), each)
    }
  }

  // A journal can name a staging folder under a host folder that doctor
  // does not scan, such as the folder of a deselected host, which a link
  // leads to a scanned folder, or in a spelling that differs from the
  // scanned one only in letter case. Doctor resolves the folders above that
  // path, so the spelling the journal recorded decides, as in sync. It never
  // resolves a link at the staging path itself, which may lead to a folder
  // of the user's.
  const unviewed: [string, JournalStaging][] = []

  for (const { recorded, journal } of recordedJournals.values()) {
    if (viewed.has(recorded)) continue

    // A scanned spelling with the same key already names this journal's
    // folder, so the journal gets no line of its own.
    const known = viewedKeys.get(key(recorded))

    const reached = realFolder(recorded)
      ? (views.get(key(tryPhysicalPath(recorded) ?? recorded)) ?? known)
      : undefined

    if (reached) {
      reached.found.push({
        requested: join(root.written, relative(root.resolved, recorded)),
        recorded,
        linked: throughLink(root, dirname(recorded)),
      })
    } else if (known === undefined && journal.action !== 'recover')
      unviewed.push([recorded, journal])
  }

  const targets = linkTargets(root.resolved, journals.keys())

  // Sync drops such a journal and gives its own advice for whatever sits at
  // the staging path, such as the command that deletes only a link there, so
  // doctor gives the same advice. A folder there that another journal's
  // staging path leads to, or into, or whose id belongs to a record that
  // stops sync or needs recovery, gets no delete command, as a scanned one.
  for (const [recorded, journal] of unviewed) {
    const isFolder = realFolder(recorded)

    const target = isFolder
      ? linkTarget(targets, tryPhysicalPath(recorded) ?? recorded, key)
      : undefined

    const { found, advice = [] } = droppedStaging(root, scope, {
      ...journal,
      staging: recorded,
      deletion: targetDeletion(target),
    })

    if (found === 'absent') continue

    const protectedById =
      isFolder && found === 'other'
        ? protectedRecordAdvice({
            id: recordId(recorded),
            records,
            unreadable,
            label,
          })
        : undefined

    // A path that leads through a link or that Atlas cannot read keeps
    // sync's advice, which names that reason, even when that path itself
    // counts among the folders that staging paths lead to or matches another
    // record by id.
    const shown =
      found === 'other'
        ? (targetAdvice(target) ?? protectedById ?? advice)
        : advice

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(join(root.written, relative(root.resolved, recorded))),
      message: droppedMessage({
        journal,
        empty: found === 'empty',
        advice: shown,
        syncStops,
        flags,
      }),
    })
  }

  for (const { folder, found } of views.values()) {
    // The spelling a journal recorded decides, and a folder that only a
    // linked host folder reaches counts as reached through a link, which
    // may lead to a folder of the user's, so it gets no delete command, as
    // in sync.
    const view =
      found.find(
        ({ recorded }) =>
          recordedJournals.get(key(recorded))?.recorded === recorded,
      ) ??
      found.find(({ recorded }) => recordedJournals.has(key(recorded))) ??
      found.find(({ linked }) => !linked) ??
      found[0]!

    const { requested, recorded, linked } = view
    const owner = recordedJournals.get(key(recorded))
    const staging = owner?.recorded ?? folder
    const journal = owner?.journal
    const target = linkTarget(targets, folder, key)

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

    // Staging folder names end in the id of their record, which names the
    // record file. A non-empty folder may still hold the copy that a record
    // moved into it, so doctor withholds its delete command when no other
    // advice already did, even when a dropped record matches it by path.
    const id = recordId(folder)
    const unread = journal === undefined ? unreadable.get(id) : undefined

    const matched =
      journal === undefined && unread === undefined && unproven !== 'empty'
        ? records.get(id)
        : undefined

    const protectedById =
      journal !== undefined &&
      journal.action !== 'recover' &&
      unproven === 'other'
        ? protectedRecordAdvice({ id, records, unreadable, label })
        : undefined

    const advice = linked
      ? linkedStagingAdvice
      : (targetAdvice(target) ??
        protectedById ??
        kept?.advice ??
        targetDeletion(target) ??
        unprovenStagingAdvice(folder) ??
        (matched ? matchedRecordAdvice(matched, label) : undefined) ??
        (journal === undefined && unproven !== 'empty'
          ? previousAdvice(folder)
          : undefined) ??
        deleteAdvice(root, scope, folder))

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(requested),
      message: stagingMessage({
        unread,
        journal,
        empty: unproven === 'empty',
        advice,
        syncStops,
        flags,
        label,
      }),
    })
  }

  return diagnostics
}

// Whether path is a folder and not a link, read without following a link.
function realFolder(path: string): boolean {
  try {
    return stat(path)?.isDirectory() === true
  } catch {
    return false
  }
}
