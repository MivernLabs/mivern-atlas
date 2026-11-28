import { join, dirname } from 'node:path'
import { readdirSync } from 'node:fs'
import { type Diagnostic } from '../project/index.ts'
import {
  type PathValue,
  displayPath,
  stat,
  writePath,
  UnsafeDestination,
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
  type SkillRoute,
} from './routes.ts'
import {
  transactionRecords,
  stagingPrefix,
  legacyStagingPrefix,
} from './transactions.ts'
import { personalManifest } from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import { hasLocalEdits, localEditsMessage } from './ownership.ts'
import { duplicateSkillDiagnostics } from './duplicates.ts'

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

  if (stat(ledger.writeLock)) {
    diagnostics.push({
      ok: false,
      level: 'fail',
      file: label(ledger.writeLock),
      message:
        'Atlas has a skill write lock. Confirm no Atlas process is writing before removing the lock.',
    })
  }

  for (const record of transactionRecords(root)) {
    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(record),
      message:
        'Recorded skill transaction needs manual review if sync cannot recover it.',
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

  const stagingLocations = [
    ...bases.map((base) => ({ base, prefix: stagingPrefix })),
    ...[...new Set(bases.map(dirname))].flatMap((base) => [
      { base, prefix: legacyStagingPrefix },
      { base, prefix: stagingPrefix },
    ]),
  ]

  const scanned = new Set<string>()

  for (const { base: requested, prefix } of stagingLocations) {
    let base

    try {
      base = writePath(root, requested, scope === 'user')

      if (!stat(base)?.isDirectory()) continue
    } catch (error) {
      if (
        !(error instanceof UnsafeDestination) &&
        (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
      )
        throw error

      continue
    }

    const key = JSON.stringify([base, prefix])

    if (scanned.has(key)) continue

    scanned.add(key)

    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue

      diagnostics.push({
        ok: true,
        level: 'warn',
        file: label(join(requested, entry.name)),
        message: 'Skill staging directory needs manual review.',
      })
    }
  }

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

      diagnostics.push(
        ...checkCopy(root, scope, name, route, {
          label: label(file),
          installed: installDirs.includes(dirname(path.requested)),
        }),
      )
    }
  }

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
