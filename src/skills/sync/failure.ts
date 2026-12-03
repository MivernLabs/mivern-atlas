import { errorMessage } from '../../errors/index.ts'
import {
  isUnresolvable,
  UnsafeDestination,
  portablePath,
  stat,
  type PathValue,
} from '../../files/index.ts'
import {
  mark,
  scopedCommandParts,
  renderLine,
  type CommandScope,
  type OutputPart,
} from '../../output/index.ts'
import { recordedSkillEntries } from '../protected-paths.ts'
import { decodeRoute } from '../routes.ts'
import { type Recovery } from '../recovery/index.ts'
import { type State } from '../state/index.ts'
import { MissingSkillCatalog } from '../local-catalog.ts'
import { findStagedSource, stagedRemovalSource } from '../staged-source.ts'
import {
  stagedSourceRestore,
  unpinnedSourceAdvice,
  unpinnedSourceAt,
  type SourceFolders,
  type StagedSource,
  type UnpinnedSource,
} from '../unpinned-sources.ts'

export type SkillFailure = {
  readonly name: string
  readonly error: unknown
  readonly message?: OutputPart[]
}

// A failed skill leaves the set of sources that recovery and retirement
// protect incomplete, so sync changes no skill.
export class SkillSyncFailure extends Error {
  constructor(readonly failures: readonly SkillFailure[]) {
    const first = failures[0]

    super(
      first?.message ? renderLine(first.message) : errorMessage(first?.error),
    )

    this.name = 'SkillSyncFailure'
  }
}

type SourceHolder = UnpinnedSource & {
  path: string
  removal?: StagedSource
}

// Find a recorded copy for each skill whose pin needs restoring. Also check
// the recorded destination of a staged copy, where its source used to be.
export function unpinnedCopyPaths(options: {
  root: PathValue
  command: CommandScope
  state: State
  sources: SourceFolders
  recoveries: readonly Recovery[]
}): ReadonlyMap<string, SourceHolder> {
  const { root, command, state, sources, recoveries } = options
  const holders = new Map<string, SourceHolder>()

  if (sources.regions.size === 0) return holders

  const checked = new Set<string>()

  for (const { name, record } of recordedSkillEntries(state)) {
    let destination: string

    try {
      destination = decodeRoute(root, command.scope, name, record).destination
    } catch {
      // The recorded route check reports an invalid route.
      continue
    }

    check(destination)
  }

  for (const recovery of recoveries) {
    const { route } = recovery
    const stagedSource = stagedRemovalSource(recovery)
    const backup = stagedSource?.previous ?? recovery.backup

    check(route.destination)

    if (backup !== undefined) {
      check(route.destination, backup, stagedSource)
      check(backup, backup, stagedSource)
    }
  }

  return holders

  function check(path: string, copy = path, removal?: StagedSource): void {
    if (path === copy && checked.has(path)) return

    if (path === copy) checked.add(path)

    try {
      const entry = stat(copy)

      if (!entry?.isDirectory() && !entry?.isSymbolicLink()) return

      for (const source of unpinnedSourceAt(path, sources)) {
        if (source.unresolved) continue

        const existing = holders.get(source.name)

        if (
          existing === undefined ||
          (existing.olderOnly && !source.olderOnly) ||
          (removal?.destinationPresent &&
            existing.removal === undefined &&
            !source.olderOnly)
        ) {
          holders.set(source.name, {
            ...source,
            path: copy,
            removal,
          })
        }
      }
    } catch (error) {
      if (!isUnresolvable(error)) throw error
    }
  }
}

export function unpinnedLockMessage(
  name: string,
  options: {
    command: CommandScope
    sources: SourceFolders
    holders: ReturnType<typeof unpinnedCopyPaths>
    syncStops?: boolean
  },
): OutputPart[] | undefined {
  const { command, sources, holders, syncStops } = options
  const unresolved = sources.regions.get(name)?.unresolved
  const holder = holders.get(name)

  if (holder === undefined && !unresolved) return

  const removal = holder?.removal

  return [
    `Missing or stale lock for skill "${name}". `,
    ...(holder === undefined || removal !== undefined
      ? []
      : [
          'Atlas found a skill copy at "',
          mark('path', portablePath(holder.path)),
          '". ',
        ]),
    ...unpinnedSourceAdvice([holder ?? { name, unresolved }], command.flags, {
      syncStops,
      removal,
    }),
  ]
}

export function explainUnpinnedSources(
  failures: readonly SkillFailure[],
  options: Parameters<typeof unpinnedCopyPaths>[0],
): readonly SkillFailure[] {
  const holders = unpinnedCopyPaths(options)

  return failures.map((failure) => {
    if (failure.error instanceof MissingSkillCatalog) {
      const removal = findStagedSource(failure.error.folder, options.recoveries)

      if (removal !== undefined) {
        return {
          ...failure,
          message: [
            failure.error.what,
            ' ',
            ...stagedSourceRestore(removal, false),
            'Then run ',
            ...scopedCommandParts('atlas sync', options.command.flags),
            '.',
          ],
        }
      }
    }

    const message = unpinnedLockMessage(failure.name, { ...options, holders })

    return message ? { ...failure, message } : failure
  })
}

// A skill plan that fails ends skill planning. An unsafe destination still
// stops the whole command, because guidance may lead into that path.
export function planSkill<T>(name: string, plan: () => T): T {
  try {
    return plan()
  } catch (error) {
    if (error instanceof UnsafeDestination) throw error

    throw new SkillSyncFailure([{ name, error }])
  }
}
