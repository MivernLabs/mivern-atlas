import { join } from 'node:path'
import {
  AtlasError,
  errorMessage,
  isProgrammingError,
} from '../../errors/index.ts'
import {
  checkWriteLockParent,
  DestinationOverlap,
  DestinationPlan,
  keptLeftovers,
  pathValue,
  planStateIgnore,
  writePath,
  staleLock,
  staleLockMessage,
  stat,
} from '../../files/index.ts'
import {
  GuidanceEditError,
  rootRules,
  rulesLabel,
  scopeRules,
} from '../../guidance/index.ts'
import {
  type Manifest,
  type PackGroups,
  type Selection,
} from '../../manifest/index.ts'
import { type Diagnostic, diagnostic, renderLine } from '../../output/index.ts'
import {
  type SkillSyncPlan,
  deleteAdvice,
  readScopeSkillPaths,
  skillWriteLockMessage,
} from '../../skills/index.ts'
import {
  type ProjectContext,
  destination,
  label,
  scopeFlags,
} from '../context.ts'
import { type ManifestLocation } from '../manifest-file.ts'
import { ScopeReceiptsError } from '../scopes/index.ts'
import { lockError } from '../write-lock.ts'
import { writePlan } from '../write-plan.ts'
import {
  type CodexBudgetSettings,
  type HostBudgetReport,
} from '../budgets/index.ts'
import { type SyncStops } from './sync-stops.ts'

const leftoverLockMessages = {
  entry:
    'Atlas cannot remove this leftover lock path, so it leaves it. Confirm that no Atlas command is running, then delete it.',
  unreadable:
    'Atlas cannot read or remove this leftover lock folder, so it leaves it. Confirm that no Atlas command is running, then delete it.',
  foreign:
    'This leftover lock folder came from another machine. Confirm that no Atlas command is running on any machine that shares this folder, then delete it.',
  unverified:
    'Atlas cannot identify the machine that wrote this leftover lock folder. Confirm that no Atlas command is running on any machine that shares this folder, then delete it.',
}

// Checks both write locks in sync's order before doctor plans guidance or
// skills, and reports any leftover lock folders cleanup cannot remove.
// Checks the parent before either lock, as sync creates a temporary folder first.
export function checkDoctorLocks(context: ProjectContext): {
  diagnostics: Diagnostic[]
  blockedLock: string | undefined
} {
  const diagnostics: Diagnostic[] = []
  const writeLock = join(context.directory, '.write-lock')

  if (stat(context.directory)) {
    try {
      checkWriteLockParent(destination(context, context.directory))
    } catch (error) {
      if (isProgrammingError(error)) throw error

      const file = label(context, writeLock)
      diagnostics.push(diagnostic('fail', file, doctorMessage(error)))

      return { diagnostics, blockedLock: file }
    }
  }

  const hasGuidanceLock = Boolean(stat(writeLock))
  const heldGuidanceLock = hasGuidanceLock && !staleLock(writeLock)

  // The next command takes over a lock whose process stopped here.
  if (hasGuidanceLock) {
    diagnostics.push(
      heldGuidanceLock
        ? diagnostic(
            'fail',
            label(context, writeLock),
            lockError(context).diagnosticMessage,
          )
        : diagnostic('warn', label(context, writeLock), staleLockMessage()),
    )
  }

  let heldSkillLock = false

  if (!heldGuidanceLock) {
    const skillLock = join(context.directory, '.skill-write-lock')
    const hasSkillLock = Boolean(stat(skillLock))
    heldSkillLock = hasSkillLock && !staleLock(skillLock)

    if (hasSkillLock) {
      const lockLabel = label(context, skillLock)

      diagnostics.push(
        heldSkillLock
          ? diagnostic('fail', lockLabel, skillWriteLockMessage(lockLabel))
          : diagnostic('warn', lockLabel, staleLockMessage()),
      )
    }
  }

  // Name leftovers that cleanup cannot read or remove and give the manual
  // step once Atlas is no longer running.
  for (const { path, reason } of keptLeftovers(context.directory)) {
    diagnostics.push(
      diagnostic('warn', label(context, path), [
        leftoverLockMessages[reason],
        ...deleteAdvice(pathValue(context.root), context.scope, path),
      ]),
    )
  }

  const blockedLock = heldGuidanceLock
    ? label(context, writeLock)
    : heldSkillLock
      ? label(context, join(context.directory, '.skill-write-lock'))
      : undefined

  return { diagnostics, blockedLock }
}

export function planGuidanceDestinations(
  context: ProjectContext,
  location: ManifestLocation,
  manifest: Manifest,
  resolved: PackGroups<Selection>,
  codexSettings: () => CodexBudgetSettings,
): SkillSyncPlan & { budgets?: readonly HostBudgetReport[] } {
  let skillPaths

  try {
    skillPaths = readScopeSkillPaths(
      context.root,
      { scope: context.scope, flags: scopeFlags(context) },
      context.homeOverride,
    )
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return { kind: 'stopped', pathsCause: errorMessage(error) }
  }

  const destinations = new DestinationPlan(context.root)

  try {
    const plan = writePlan(context, location, manifest, resolved, {
      dryRun: true,
      destinations,
      skillPaths,
    })

    return {
      kind: 'ready',
      destinations,
      budgets: plan.budgets('current', codexSettings),
    }
  } catch (error) {
    if (isProgrammingError(error)) throw error

    if (error instanceof DestinationOverlap) {
      return {
        kind: 'overlap',
        diagnostic: diagnostic(
          'fail',
          label(context, error.requested),
          errorMessage(error),
        ),
      }
    }

    if (error instanceof GuidanceEditError)
      return { kind: 'stopped', file: error.file }

    const message = doctorMessage(error)

    const file =
      error instanceof ScopeReceiptsError ? error.file : location.label

    return {
      kind: 'stopped',
      diagnostic: diagnostic('fail', file, message),
    }
  }
}

// Adds the line for where sync's guidance plan stops and returns its file.
export function applyGuidanceResult(
  diagnostics: Diagnostic[],
  syncPlan: SkillSyncPlan,
): string | undefined {
  if (syncPlan.kind === 'overlap') {
    const existing = diagnostics.findIndex(
      (item) => item.file === syncPlan.diagnostic.file,
    )

    if (existing === -1) diagnostics.push(syncPlan.diagnostic)
    else diagnostics[existing] = syncPlan.diagnostic

    return syncPlan.diagnostic.file
  }

  if (syncPlan.kind !== 'stopped') return

  if (syncPlan.diagnostic === undefined) return syncPlan.file

  const text = renderLine(syncPlan.diagnostic.message)

  const duplicate = diagnostics.find(
    (item) => !item.ok && renderLine(item.message) === text,
  )

  if (duplicate) return duplicate.file

  diagnostics.push(syncPlan.diagnostic)

  return syncPlan.diagnostic.file
}

// Outside a dry run, sync reads the root and then each scope rule folder
// before it reads the skill state. Doctor reports each folder it cannot read
// and returns whether the root rules failed and which scopes' rules failed.
export function checkRules(
  context: ProjectContext,
  folders: readonly string[],
  stops: SyncStops,
): {
  diagnostics: Diagnostic[]
  rootFailed: boolean
  failedScopes: Set<string>
} {
  const diagnostics: Diagnostic[] = []
  const failedScopes = new Set<string>()

  const check = (file: (error: unknown) => string, read: () => unknown) => {
    try {
      read()

      return true
    } catch (error) {
      if (isProgrammingError(error)) throw error

      const message = doctorMessage(error)
      stops.stop('rules', file(error), message)
      diagnostics.push(diagnostic('fail', file(error), message))

      return false
    }
  }

  const rootFailed = !check(
    () => rulesLabel(context.scope),
    () => rootRules(context.root, context.scope),
  )

  for (const folder of folders) {
    const read = () => scopeRules(context.root, folder, folders)

    // Reading scope rules also checks the scope folder itself. A failure
    // there names the folder, as the scope's other lines do.
    const file = (error: unknown) =>
      scopeFolderError(context, folder) === errorMessage(error)
        ? folder
        : rulesLabel(context.scope, folder)

    if (!check(file, read)) failedScopes.add(folder)
  }

  return { diagnostics, rootFailed, failedScopes }
}

function scopeFolderError(
  context: ProjectContext,
  folder: string,
): string | undefined {
  try {
    writePath(context.root, join(context.root, folder), false)
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return errorMessage(error)
  }
}

// Without a personal profile, sync's guidance step only plans
// .atlas/.gitignore, and a failure stops sync before skill planning.
export function checkStateIgnore(
  context: ProjectContext,
  stops: SyncStops,
): Diagnostic[] {
  try {
    planStateIgnore(context.root, true)

    return []
  } catch (error) {
    if (isProgrammingError(error)) throw error

    const file = label(context, join(context.directory, '.gitignore'))
    const message = doctorMessage(error)
    stops.stop('guidance-plan', file, message)

    return [diagnostic('fail', file, message)]
  }
}

export function doctorMessage(error: unknown): string {
  return error instanceof AtlasError
    ? error.diagnosticMessage
    : errorMessage(error)
}
