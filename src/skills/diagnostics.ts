import { join, dirname } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import {
  displayPath,
  stat,
  staleLock,
  staleLockMessage,
} from '../files/index.ts'
import {
  legacyCodexSkillDirs,
  copilotHome,
  coverSkillDirs,
} from '../hosts/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type SkillScope,
  type SkillHost,
  SkillState,
  lockedPin,
  installRecords,
  migrateSkillState,
} from './state/index.ts'
import {
  scopeDirectory,
  requestedBases,
  decodeRoute,
  hostUsesRoute,
  selectionRoot,
} from './routes.ts'
import { personalManifest } from './sources.ts'
import { movedPackSources } from './moved-sources.ts'
import { syncHosts } from './sync-hosts.ts'
import { editedMarker, editedMarkerMessage } from './ownership.ts'
import {
  copyPin,
  leftoverStaging,
  leftoverCopies,
  hostFolders,
  retirementCheck,
} from './retirement/index.ts'
import { marker } from './resources.ts'
import { duplicateSkillDiagnostics } from './duplicates.ts'
import { scanSkillJournals } from './journal-diagnostics.ts'
import { selectedReaders } from './readers.ts'
import { selectedSources } from './kept-copy.ts'
import { routeDiagnostics } from './route-diagnostics.ts'

export function skillDiagnostics(
  directory: string,
  scope: SkillScope,
  selected: SkillHost[],
  home?: string,
): Diagnostic[] {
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

  const scannedJournals = scanSkillJournals({
    root,
    scope,
    label,
    readers: selectedReaders({
      root,
      scope,
      state,
      active: scope === 'user' ? selected : undefined,
      profile: profile !== undefined,
    }),
    loading: selectedSources(
      root,
      scope === 'user',
      state.pins,
      state.selections,
    ),
  })

  const { journals, unreadable, pending, stoppedRoutes, stoppedCopies } =
    scannedJournals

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
      unreadable,
      syncStops: scannedJournals.syncStops,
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
      message: `Skill "${name}" has a lock entry but no selection. Run atlas skill remove ${name}${scope === 'user' ? ' --scope user' : ''} to clear it.`,
    })
  }

  const retirement = retirementCheck({
    root,
    scope,
    state,
    legacyPins: raw.pins,
    active: scope === 'user' ? selected : undefined,
    profile: profile !== undefined,
  })

  for (const [name, selection] of Object.entries(state.selections)) {
    let pin

    try {
      pin = lockedPin(state, name, selection)
    } catch (error) {
      diagnostics.push({
        ok: false,
        level: 'fail',
        file: label(ledger.lock),
        message: errorMessage(error),
      })

      continue
    }

    const { hosts, machineHosts, skip } = syncHosts({
      name,
      selection,
      installs: installRecords(state, name),
      active: scope === 'user' ? selected : undefined,
      profile: profile !== undefined,
    })

    if (skip) {
      diagnostics.push({
        ok: true,
        level: 'warn',
        file: '~/.atlas/atlas.skills.json',
        message: skip,
      })

      continue
    }

    const installDirs = coverSkillDirs(hosts, scope)

    const moved = movedPackSources({
      root: scope === 'user' ? selectionRoot(root, selection) : directory,
      selection,
      skill: pin,
      records: installRecords(state, name),
      home: scope === 'user' ? root : undefined,
    })

    for (const path of pin.paths ?? []) {
      if (
        path.adopted &&
        scope === 'project' &&
        !installDirs.includes(dirname(path.requested))
      )
        continue

      const route = decodeRoute(root, scope, name, path)
      const file = join(route.destination, 'SKILL.md')

      if (
        machineHosts !== undefined &&
        !hostUsesRoute(root, route, machineHosts)
      ) {
        diagnostics.push({
          ok: true,
          level: 'warn',
          file: label(file),
          message:
            'Skipped recorded skill path because no selected host on this machine uses it.',
        })

        continue
      }

      const installed =
        installDirs.includes(dirname(path.requested)) &&
        !pending.has(route.destination)

      const record = installRecords(state, name)?.find(
        ({ requested, destination }) =>
          requested === path.requested && destination === path.destination,
      )

      const edited =
        installed &&
        record !== undefined &&
        editedMarker(
          route.destination,
          copyPin(pin, record, moved),
          record.identity,
          scope === 'user' ? root : undefined,
          {
            legacySource: raw.pins[name]?.source,
            catalogRoot:
              scope === 'user' ? selectionRoot(root, selection) : undefined,
          },
        )

      diagnostics.push(
        ...routeDiagnostics({
          root,
          scope,
          name,
          route,
          label: label(file),
          installed,
          reported: stoppedRoutes.some(
            ({ requested, destination }) =>
              requested === route.requested &&
              destination === route.destination,
          ),
          stopped: stoppedCopies.has(route.destination),
          retirement,
        }),
        ...(edited
          ? [
              {
                ok: true,
                level: 'warn' as const,
                file: label(join(route.destination, marker)),
                message: editedMarkerMessage(route.destination),
              },
            ]
          : []),
      )
    }
  }

  diagnostics.push(
    ...leftoverCopies({
      root,
      scope,
      bases,
      folders,
      state,
      pending,
      stopped: stoppedCopies,
      label,
      retirement,
    }),
  )

  // The duplicate scan reads host folders too, so doctor names the folders
  // that any scan skipped after it.
  const duplicates = duplicateSkillDiagnostics({
    root,
    scope,
    selected,
    state: raw,
    folders,
    home,
  })

  return [...diagnostics, ...folders.unreadable(label), ...duplicates]
}
