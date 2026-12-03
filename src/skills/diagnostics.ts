import { dirname, join } from 'node:path'
import { type CommandScope, scopedCommand } from '../output/index.ts'
import { type Diagnostic } from '../project/index.ts'
import {
  displayPath,
  stat,
  staleLock,
  staleLockMessage,
} from '../files/index.ts'
import { legacyCodexSkillDirs, copilotHome } from '../hosts/index.ts'
import {
  type SkillHost,
  SkillState,
  matchingPin,
  migrateSkillState,
} from './state/index.ts'
import { scopeDirectory, requestedBases } from './routes.ts'
import { personalManifest } from './sources.ts'
import {
  leftoverStaging,
  leftoverCopies,
  hostFolders,
  retirementCheck,
} from './retirement/index.ts'
import { duplicateSkillDiagnostics } from './duplicates.ts'
import { scanSkillJournals } from './journal-diagnostics.ts'
import { selectedReaders } from './readers.ts'
import { selectedSources } from './kept-copy.ts'
import { selectionDiagnostics } from './selection-diagnostics.ts'
import { unpinnedCopyPaths } from './sync/index.ts'
import { recordedRouteDiagnostics } from './recorded-route-diagnostics.ts'

export function skillDiagnostics(
  directory: string,
  command: CommandScope,
  selected: SkillHost[],
  home?: string,
): Diagnostic[] {
  const { scope, flags } = command

  const root = scopeDirectory(
    directory,
    scope,
    scope === 'user' ? directory : undefined,
  )

  const ledger = new SkillState(root, scope)
  const diagnostics: Diagnostic[] = []

  const label = (file: string) =>
    displayPath(root, file, scope === 'user' ? '~/' : '')

  // The next command takes over a lock whose process stopped here.
  if (stat(ledger.writeLock)) {
    diagnostics.push(
      staleLock(ledger.writeLock)
        ? {
            ok: true,
            level: 'warn',
            file: label(ledger.writeLock),
            message: staleLockMessage(),
          }
        : {
            ok: false,
            level: 'fail',
            file: label(ledger.writeLock),
            message:
              'Atlas has a skill write lock. Confirm no Atlas process is writing before removing the lock.',
          },
    )
  }

  const raw = ledger.read()
  const profile = scope === 'user' ? personalManifest(root) : undefined

  const state = migrateSkillState(
    raw,
    scope === 'user' ? root : undefined,
    profile !== undefined,
  )

  const sources = selectedSources(
    root,
    scope === 'user',
    state.pins,
    state.selections,
  )

  const scannedJournals = scanSkillJournals({
    root,
    command,
    label,
    state,
    readers: selectedReaders({
      root,
      scope,
      state,
      active: scope === 'user' ? selected : undefined,
      profile: profile !== undefined,
    }),
    loading: sources,
  })

  const {
    journals,
    records,
    unreadable,
    pending,
    restoringCopies,
    recoveries,
    stoppedRoutes,
    stoppedCopies,
    syncStops,
  } = scannedJournals

  const holders = unpinnedCopyPaths({
    root,
    command,
    state,
    sources,
    recoveries,
  })

  const sourceRemovals = new Map<string, 'lock' | 'removal'>()
  const reportedCopies = new Set(stoppedCopies)

  for (const holder of holders.values()) {
    if (holder.removal !== undefined) {
      sourceRemovals.set(dirname(holder.path), 'lock')

      if (holder.removal.destinationPresent)
        reportedCopies.add(holder.removal.destination)
    }
  }

  for (const recovery of recoveries) {
    if (
      recovery.removal?.action === 'restore-source' &&
      recovery.removal.sources.length === 0
    ) {
      sourceRemovals.set(recovery.staging, 'removal')

      if (recovery.removal.destinationPresent)
        reportedCopies.add(recovery.route.destination)
    }
  }

  diagnostics.push(...scannedJournals.diagnostics)

  const bases = [
    ...requestedBases(root, scope),
    ...(scope === 'user' && selected.includes('codex')
      ? legacyCodexSkillDirs(root.written, home)
      : []),
    ...(scope === 'user' && selected.includes('copilot')
      ? [join(copilotHome(root.written, home), 'skills')]
      : []),
  ]

  // Both scans read the host skill folders through one reader, so doctor
  // names a folder it cannot read once.
  const folders = hostFolders(root, scope)

  diagnostics.push(
    ...leftoverStaging({
      root,
      scope,
      bases,
      folders,
      journals,
      records,
      unreadable,
      sourceRemovals,
      syncStops,
      flags,
      label,
    }),
  )

  if (raw.foreignRoutes)
    diagnostics.push({
      ok: true,
      level: 'warn',
      file: '~/.atlas/atlas.skills.lock.json',
      message: 'Skipped legacy skill paths outside this home.',
    })

  // A removal interrupted between its two state writes leaves a lock entry
  // without a selection. Sync ignores it, and skill remove clears it.
  for (const name of Object.keys(state.pins)) {
    if (Object.hasOwn(state.selections, name)) continue

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(ledger.lock),
      message: `Skill "${name}" has a lock entry but no selection. Run ${scopedCommand(`atlas skill remove ${name}`, flags)} to clear it.`,
    })
  }

  const skillFiles = (name: string) => {
    const selection = Object.hasOwn(state.selections, name)
      ? state.selections[name]!
      : undefined

    if (!selection) return undefined

    const pin = matchingPin(state, name, selection)

    if (!pin) return undefined

    try {
      return ledger.cached(pin)?.files
    } catch {
      return undefined
    }
  }

  const retirement = retirementCheck({
    root,
    ...command,
    state,
    legacyPins: raw.pins,
    active: scope === 'user' ? selected : undefined,
    profile: profile !== undefined,
    skillFiles,
  })

  const selectedCopies = selectionDiagnostics({
    directory,
    root,
    scope,
    selected,
    profile: profile !== undefined,
    state,
    legacyPins: raw.pins,
    lockLabel: label(ledger.lock),
    sources,
    holders,
    label,
    pending,
    restoringCopies,
    stoppedRoutes,
    stoppedCopies,
    syncStops,
    flags,
    skillFiles,
    retirement,
  })

  diagnostics.push(...selectedCopies.diagnostics)

  const recordedRoutes = recordedRouteDiagnostics({
    root,
    scope,
    state,
    stoppedRoutes,
    reportedCopies: selectedCopies.deniedCopies,
    label,
  })

  diagnostics.push(...recordedRoutes.diagnostics)

  const denied = new Set([
    ...selectedCopies.deniedCopies,
    ...recordedRoutes.failedCopies,
  ])

  const deniedIdentities = new Set([
    ...selectedCopies.deniedIdentities,
    ...recordedRoutes.failedIdentities,
  ])

  const leftovers = leftoverCopies({
    root,
    scope,
    bases,
    folders,
    state,
    pending,
    reportedCopies,
    syncStops,
    flags,
    denied,
    deniedIdentities,
    skillFiles,
    sources,
    label,
    retirement,
  })

  diagnostics.push(...leftovers.diagnostics)

  const duplicateDenied = new Set([...denied, ...leftovers.failedCopies])

  const duplicateDeniedIdentities = new Set([
    ...deniedIdentities,
    ...leftovers.failedIdentities,
  ])

  // The duplicate scan reads host folders too, so doctor names the folders
  // that any scan skipped after it.
  const duplicates = duplicateSkillDiagnostics({
    root,
    scope,
    selected,
    state,
    folders,
    denied: duplicateDenied,
    deniedIdentities: duplicateDeniedIdentities,
    stopped: stoppedCopies,
    retirement,
    skillFiles,
    home,
  })

  return [...diagnostics, ...folders.unreadable(label), ...duplicates]
}
