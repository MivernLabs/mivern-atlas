import { SkillLineEndingError } from '../checkout-line-endings.ts'
import { AtlasError, errorMessage } from '../../errors/index.ts'
import {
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
import { unresolvedMessage, walkPathForms } from '../path-forms.ts'
import { errorCode, isBrokenPathCode } from '../link-walk.ts'
import { checkKernelLinkLimit } from '../link-limits.ts'
import { routePlanError, routePlanCause } from '../route-plan-error.ts'
import { BlockedSkillCopy } from '../copy-obstruction.ts'
import { recordedSkillEntries } from '../protected-paths.ts'
import { decodeRoute, type SkillRoute } from '../routes.ts'
import { type BlockedRemovalRestore, type Recovery } from '../recovery/index.ts'
import { type State } from '../state/index.ts'
import { MissingSkillCatalog } from '../local-catalog.ts'
import { findStagedSource, stagedRemovalSource } from '../staged-source.ts'
import { type SourceFolders } from '../source-holders.ts'
import {
  stagedSourceRestore,
  unpinnedSourceAdvice,
  unpinnedSourceAt,
  type StagedSource,
  type UnpinnedSource,
} from '../unpinned-sources.ts'

export type SkillFailure = {
  readonly name: string
  readonly error: unknown
  readonly requested?: string
  readonly message?: OutputPart[]
}

export function skillFailurePrefix(failure: SkillFailure): string {
  return failure.message === undefined &&
    (failure.error instanceof BlockedSkillCopy ||
      failure.error instanceof SkillLineEndingError)
    ? ''
    : `Skill "${failure.name}" did not sync. `
}

export function formatSkillFailure(failure: SkillFailure): OutputPart[] {
  const prefix = skillFailurePrefix(failure)

  if (failure.message !== undefined) return [prefix, ...failure.message]

  if (failure.error instanceof SkillLineEndingError) return [failure.error.what]

  const cause =
    failure.error instanceof AtlasError
      ? failure.error.diagnosticMessage
      : errorMessage(failure.error)

  return [prefix + cause]
}

// A failed skill leaves the set of sources that recovery and retirement
// protect incomplete, so sync changes no skill.
export class SkillSyncFailure extends Error {
  constructor(
    readonly failures: readonly SkillFailure[],
    readonly unreadablePaths: ReadonlyMap<string, string> = new Map(),
    readonly phase: 'load' | 'plan' = 'load',
  ) {
    const first = failures[0]

    super(
      first?.message ? renderLine(first.message) : errorMessage(first?.error),
    )

    this.name = 'SkillSyncFailure'
  }
}

type SourceHolder = UnpinnedSource & {
  path: string
  removal?: CopyRemoval
}

type CopyRemoval = StagedSource & { blocked?: true }

// Find a recorded copy for each skill whose pin needs restoring. Also check
// the recorded destination of a staged copy, where its source used to be.
export function unpinnedCopyPaths(options: {
  root: PathValue
  command: CommandScope
  state: State
  sources: SourceFolders
  recoveries: readonly Recovery[]
  blockedRestores?: ReadonlyMap<string, BlockedRemovalRestore>
  unreadablePaths?: Map<string, string>
}): ReadonlyMap<string, SourceHolder> {
  const {
    root,
    command,
    state,
    sources,
    recoveries,
    blockedRestores,
    unreadablePaths,
  } = options

  const holders = new Map<string, SourceHolder>()

  if (sources.regions.size === 0 && unreadablePaths === undefined)
    return holders

  const checked = new Set<string>()

  for (const { name, record } of recordedSkillEntries(state)) {
    let route: SkillRoute

    try {
      route = decodeRoute(root, command.scope, name, record)
    } catch {
      // The recorded route check reports an invalid route.
      continue
    }

    check(route.destination, { requested: route.requested })
  }

  if (sources.regions.size === 0) return holders

  for (const recovery of recoveries) {
    const { route } = recovery
    const stagedSource = stagedRemovalSource(recovery)
    const backup = stagedSource?.previous ?? recovery.backup

    check(route.destination)

    if (backup !== undefined) {
      check(route.destination, { copy: backup, removal: stagedSource })
      check(backup, { removal: stagedSource })
    }
  }

  for (const [destination, { previous, complete }] of blockedRestores ?? []) {
    // The journal already checked the route and the staged copy. Doctor's
    // journal line asks the user to move the obstruction aside first.
    check(destination, {
      copy: previous,
      removal: { destination, previous, complete, blocked: true },
    })
  }

  return holders

  function check(
    path: string,
    options: {
      copy?: string
      requested?: string
      removal?: CopyRemoval | undefined
    } = {},
  ): void {
    const { copy = path, requested = copy, removal } = options
    const key = `${requested}\0${copy}`

    if (path === copy && checked.has(key)) return

    if (path === copy) checked.add(key)

    if (!canResolve(requested) || (requested !== copy && !canResolve(copy)))
      return
    if (sources.regions.size === 0) return

    try {
      const entry = stat(copy)

      if (!entry?.isDirectory() && !entry?.isSymbolicLink()) return

      for (const source of unpinnedSourceAt(path, sources)) {
        if (source.unresolved) continue

        const existing = holders.get(source.name)

        if (
          existing === undefined ||
          (existing.olderOnly && !source.olderOnly) ||
          ((removal?.destinationPresent || removal?.blocked) &&
            existing.removal === undefined &&
            (existing.olderOnly || !source.olderOnly))
        ) {
          holders.set(source.name, {
            ...source,
            path: copy,
            removal,
          })
        }
      }
    } catch (error) {
      const code = errorCode(error)

      if (code === undefined) throw error
      if (isBrokenPathCode(code)) return

      const failedPath = (error as NodeJS.ErrnoException).path ?? copy
      unreadablePaths?.set(failedPath, unresolvedMessage(failedPath, code))
    }
  }

  function canResolve(path: string): boolean {
    try {
      checkKernelLinkLimit(path, walkPathForms(path))

      return true
    } catch (error) {
      if (!(error instanceof UnsafeDestination)) throw error

      unreadablePaths?.set(path, error.message)

      return false
    }
  }
}

export function unpinnedLockMessage(
  name: string,
  options: {
    command: CommandScope
    sources: SourceFolders
    holders: ReadonlyMap<string, SourceHolder>
  },
): OutputPart[] | undefined {
  const { command, sources, holders } = options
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
      removal,
    }),
  ]
}

export function explainUnpinnedSources(
  failures: readonly SkillFailure[],
  options: Parameters<typeof unpinnedCopyPaths>[0] & {
    unreadablePaths: Map<string, string>
  },
): SkillSyncFailure {
  const holders = unpinnedCopyPaths(options)

  const explained = failures.map((failure) => {
    if (failure.error instanceof MissingSkillCatalog) {
      const removal = findStagedSource(failure.error.folder, options.recoveries)

      if (removal !== undefined) {
        return {
          ...failure,
          message: [
            failure.error.what,
            ' ',
            ...stagedSourceRestore(removal),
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

  return new SkillSyncFailure(explained, options.unreadablePaths)
}

// A skill plan that fails ends skill planning. An unsafe destination still
// stops the whole command, because guidance may lead into that path.
export function planSkill<T>(name: string, plan: () => T): T {
  try {
    return plan()
  } catch (error) {
    const cause = routePlanCause(error)

    if (cause instanceof UnsafeDestination) throw error

    const requested = routePlanError(error)?.requested

    throw new SkillSyncFailure(
      [{ name, error: cause, requested }],
      new Map(),
      'plan',
    )
  }
}
