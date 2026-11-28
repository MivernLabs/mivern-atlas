import { join, dirname } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import {
  type PathValue,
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
  checkSkillRoute,
  selectionRoot,
  type SkillRoute,
} from './routes.ts'
import { transactionRecords, readTransaction } from './transactions.ts'
import { copiedStaging } from './remove-copy.ts'
import { personalManifest } from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import {
  hasLocalEdits,
  localEditsMessage,
  editedMarker,
  editedMarkerMessage,
} from './ownership.ts'
import { copyPin } from './retire.ts'
import { marker } from './resources.ts'
import { duplicateSkillDiagnostics } from './duplicates.ts'
import {
  leftoverStaging,
  leftoverCopies,
  retirementCheck,
} from './leftovers.ts'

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
            message: staleLockMessage,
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

  // A staging folder that a journal names belongs to that journal's
  // recovery. Any other one is left from a crash, and the user deletes it.
  const journaled = new Set<string>()
  // Copies a journal is still changing, which sync finishes first.
  const pending = new Set<string>()
  // Staging folders of removal journals that a copied project or profile
  // carried, which sync drops.
  const copied = new Set<string>()

  for (const { record } of transactionRecords(root)) {
    let foreign = false

    try {
      const transaction = readTransaction(record)
      const staging = join(root.resolved, transaction.staging)

      foreign =
        transaction.removal === true &&
        copiedStaging({
          record,
          transaction,
          staging,
          route: { requested: '', destination: '' },
        })

      if (foreign) copied.add(staging)
      else {
        journaled.add(staging)
        pending.add(join(root.resolved, transaction.route.destination))
      }
    } catch {
      // The journal's own warning covers a record Atlas cannot read.
    }

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(record),
      message: foreign
        ? 'Recorded skill removal names a staging folder that this machine did not create, as in a copied project or profile. atlas sync drops the record and leaves the skill copy as it is.'
        : 'Recorded skill transaction needs manual review if sync cannot recover it.',
    })
  }

  const bases = [
    ...requestedBases(root, scope),
    ...(scope === 'user' && selected.includes('codex')
      ? legacyCodexSkillDirs(root.written, home)
      : []),
    ...(scope === 'user' && selected.includes('copilot')
      ? [join(copilotHome(root.written, home), 'skills')]
      : []),
  ]

  diagnostics.push(
    ...leftoverStaging(root, scope, bases, { journaled, copied }, label),
  )

  const raw = ledger.read()
  const profile = scope === 'user' ? personalManifest(root) : undefined

  const state = migrateSkillState(
    raw,
    scope === 'user' ? root : undefined,
    profile !== undefined,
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
          copyPin(pin, record),
          record.identity,
          scope === 'user' ? root : undefined,
          {
            legacySource: raw.pins[name]?.source,
            catalogRoot:
              scope === 'user' ? selectionRoot(root, selection) : undefined,
          },
        )

      diagnostics.push(
        ...checkCopy(root, scope, name, route, {
          label: label(file),
          installed,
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

  const retirement = retirementCheck({
    root,
    scope,
    state,
    legacyPins: raw.pins,
    active: scope === 'user' ? selected : undefined,
    profile: profile !== undefined,
  })

  diagnostics.push(
    ...leftoverCopies(root, scope, bases, state, pending, label, retirement),
  )

  return [
    ...diagnostics,
    ...duplicateSkillDiagnostics(root, scope, selected, raw, home),
  ]
}

// Sync installs this route, so a missing or edited copy stops it.
function checkCopy(
  root: PathValue,
  scope: SkillScope,
  name: string,
  route: SkillRoute,
  options: { label: string; installed: boolean },
): Diagnostic[] {
  const fail = (message: string): Diagnostic[] => [
    { ok: false, level: 'fail', file: options.label, message },
  ]

  try {
    checkSkillRoute(root, scope, route)

    if (!stat(join(route.destination, 'SKILL.md'))?.isFile())
      return fail(
        `Skill "${name}" is missing from its recorded install path. Run atlas sync.`,
      )

    if (options.installed && hasLocalEdits(route.destination, scope === 'user'))
      return fail(localEditsMessage(route.destination))

    return []
  } catch (error) {
    return fail(errorMessage(error))
  }
}
