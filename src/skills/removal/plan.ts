import { dirname } from 'node:path'
import {
  mark,
  scopedCommand,
  toned,
  type OutputLine,
} from '../../output/index.ts'
import { type PathValue } from '../../files/index.ts'
import { hosts as registry, skillDirs } from '../../hosts/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type InstallPath,
  matchingPin,
  installRecords,
} from '../state/index.ts'
import { syncHosts } from '../sync-hosts.ts'
import { planCopyRemoval } from './copy-plan.ts'
import { remainingHosts, removalContext } from './candidates.ts'

export type RemoveOptions = {
  scope: SkillScope
  // The project context's flags for this scope, which printed steps repeat.
  flags: string | undefined
  home?: string
  hosts?: SkillHost[]
  dryRun?: boolean
  // Reports each completed or previewed recovery even if a later step fails.
  onRecovery?: (line: OutputLine) => void
}

export type RemovalPlan = Extract<
  ReturnType<typeof planRemoval>,
  { kind: 'plan' }
>

// Decides which copies of a skill to delete and the skill state afterwards.
// It deletes a copy only when this machine's install record shows that Atlas
// created that folder there, the folder's identity is still the recorded
// one, its ownership file and files match the pin, no remaining host reads
// it and it holds no source folder of a selected skill. It keeps every
// other copy,
// says why and gives the command that deletes it by hand. It refuses a copy
// Atlas created that has local edits.
export function planRemoval(
  root: string,
  scope: PathValue,
  ledger: SkillState,
  name: string,
  options: RemoveOptions,
) {
  const user = options.scope === 'user'

  const { raw, state, active, profile } = removalContext(
    scope,
    ledger,
    root,
    options,
  )

  const selection = Object.hasOwn(state.selections, name)
    ? state.selections[name]
    : undefined

  const recordedPin = Object.hasOwn(state.pins, name)
    ? state.pins[name]
    : undefined

  // A rerun after sync finished an interrupted removal finds nothing left.
  if (!selection && !recordedPin) return { kind: 'absent' as const }

  // Without a lock entry for this selection, nothing proves which copies
  // Atlas published, so removal keeps them all.
  const pin = selection ? matchingPin(state, name, selection) : recordedPin

  if (!pin && options.hosts)
    throw new Error(
      `Skill "${name}" has a missing or stale lock entry. Run ${scopedCommand(`atlas skill remove ${name}`, options.flags)} without --host to remove its selection and lock entry.`,
    )

  const current = selection
    ? syncHosts({
        name,
        selection,
        installs: installRecords(state, name),
        active,
        profile,
      }).hosts
    : []

  const { remaining, removed, absent } = remainingHosts(
    name,
    selection,
    current,
    options.hosts,
  )

  if (removed !== undefined && removed.length === 0)
    return { kind: 'unselected' as const, absent, hosts: remaining ?? [] }

  const dirsOf = (ids: readonly SkillHost[] | undefined) =>
    registry
      .filter(({ id }) => ids?.includes(id))
      .flatMap((host) => skillDirs(host, options.scope))

  const keptDirs = new Set(dirsOf(remaining))

  const { copies, kept, owned, markerOwned, ownership, others } =
    planCopyRemoval({
      root,
      scope,
      scopeType: options.scope,
      flags: options.flags,
      name,
      raw,
      state,
      selection,
      pin,
      recordedPin,
      current,
      remaining,
      removed,
    })

  const selections = { ...state.selections }
  const pins = { ...state.pins }
  const installs = { ...state.installs }
  const lockRoutes = { ...state.lockRoutes }

  if (remaining === undefined) {
    for (const map of [selections, pins, installs, lockRoutes]) delete map[name]
  } else {
    const keptRoute = ({ requested }: InstallPath) =>
      keptDirs.has(dirname(requested))

    selections[name] = {
      ...selection!,
      hosts: [...remaining].sort(),
      ...(user ? { fixedHosts: true as const } : {}),
    }

    pins[name] = { ...pin!, paths: pin!.paths?.filter(keptRoute) }

    for (const map of [installs, lockRoutes])
      if (Object.hasOwn(map, name)) map[name] = map[name]!.filter(keptRoute)
  }

  const verb = options.dryRun ? 'Would remove' : 'Removed'

  const summary: OutputLine =
    remaining === undefined
      ? toned('success', [
          `${verb} skill `,
          mark('skill', name),
          ' from its selection and lock.',
        ])
      : toned('success', [
          `${verb} ${removed!.join(', ')} from skill `,
          mark('skill', name),
          `. It stays selected for ${remaining.join(', ')}.`,
        ])

  return {
    kind: 'plan' as const,
    state: { selections, pins, installs, lockRoutes },
    copies,
    kept,
    absent,
    summary,
    owned,
    markerOwned,
    ownership,
    others,
  }
}
