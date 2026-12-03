import { join } from 'node:path'
import {
  AtlasError,
  errorMessage,
  isProgrammingError,
} from '../../errors/index.ts'
import {
  DestinationOverlap,
  DestinationPlan,
  keptLeftovers,
  pathValue,
  staleLock,
  staleLockMessage,
  stat,
} from '../../files/index.ts'
import { GuidanceEditError } from '../../guidance/index.ts'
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
import { type ProjectContext, label, scopeFlags } from '../context.ts'
import { type ManifestLocation } from '../manifest-file.ts'
import { ScopeReceiptsError } from '../scopes/index.ts'
import { lockError } from '../write-lock.ts'
import { writePlan } from '../write-plan.ts'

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
// Stops at .write-lock when it is held, matching sync.
export function checkDoctorLocks(context: ProjectContext): {
  diagnostics: Diagnostic[]
  heldLock: boolean
} {
  const diagnostics: Diagnostic[] = []
  const writeLock = join(context.directory, '.write-lock')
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

  return { diagnostics, heldLock: heldGuidanceLock || heldSkillLock }
}

export function planGuidanceDestinations(
  context: ProjectContext,
  location: ManifestLocation,
  manifest: Manifest,
  resolved: PackGroups<Selection>,
): SkillSyncPlan {
  let skillPaths

  try {
    skillPaths = readScopeSkillPaths(
      context.root,
      { scope: context.scope, flags: scopeFlags(context) },
      context.homeOverride,
    )
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return { kind: 'stopped' }
  }

  const destinations = new DestinationPlan(context.root)

  try {
    writePlan(context, location, manifest, resolved, {
      dryRun: true,
      destinations,
      skillPaths,
    })

    return { kind: 'ready', destinations }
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

    if (error instanceof GuidanceEditError) return { kind: 'stopped' }

    const message =
      error instanceof AtlasError
        ? error.diagnosticMessage
        : errorMessage(error)

    const file =
      error instanceof ScopeReceiptsError ? error.file : location.label

    return {
      kind: 'stopped',
      diagnostic: diagnostic('fail', file, message),
    }
  }
}

export function applyGuidanceResult(
  diagnostics: Diagnostic[],
  syncPlan: SkillSyncPlan,
): void {
  if (syncPlan.kind === 'overlap') {
    const existing = diagnostics.findIndex(
      (item) => item.file === syncPlan.diagnostic.file,
    )

    if (existing === -1) diagnostics.push(syncPlan.diagnostic)
    else diagnostics[existing] = syncPlan.diagnostic

    return
  }

  if (syncPlan.kind === 'stopped' && syncPlan.diagnostic !== undefined) {
    const text = renderLine(syncPlan.diagnostic.message)

    const duplicate = diagnostics.some(
      (item) => !item.ok && renderLine(item.message) === text,
    )

    if (!duplicate) diagnostics.push(syncPlan.diagnostic)
  }
}
