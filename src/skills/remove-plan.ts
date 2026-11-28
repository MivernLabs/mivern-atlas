import { join, dirname } from 'node:path'
import { type PathValue, portablePath, stat } from '../files/index.ts'
import {
  detectHosts,
  hosts as registry,
  skillDirs,
  coverSkillDirs,
} from '../hosts/index.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillHost,
  type SkillSelection,
  type SkillPin,
  type InstallPath,
  lockedPin,
  migrateSkillState,
} from './state/index.ts'
import {
  type SkillRoute,
  decodeRoute,
  skillRoute,
  selectionRoot,
} from './routes.ts'
import { personalManifest } from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import { checkObsolete, copyPin } from './retire.ts'
import { hasLocalEdits, localEditsMessage } from './ownership.ts'
import { UnsupportedSkillResource } from './resources.ts'

export type RemoveOptions = {
  scope: SkillScope
  home?: string
  hosts?: SkillHost[]
  dryRun?: boolean
}

type Copy = SkillRoute & { dir: string; recorded?: InstallPath }

export type RemovalPlan = ReturnType<typeof planRemoval>

// Decides which copies of a skill to delete and the skill state afterwards.
// It deletes only copies whose ownership file and files match the pin, and
// refuses a managed copy with local edits.
export function planRemoval(
  root: string,
  scope: PathValue,
  ledger: SkillState,
  name: string,
  options: RemoveOptions,
) {
  const user = options.scope === 'user'
  const raw = ledger.read()
  const manifest = user ? personalManifest(scope) : undefined

  const active = user
    ? (manifest?.hosts ??
      detectHosts(scope.written, process.env.PATH ?? '', root, options.home))
    : undefined

  const state = migrateSkillState(
    raw,
    user ? scope : undefined,
    manifest !== undefined,
  )

  const selection = Object.hasOwn(state.selections, name)
    ? state.selections[name]
    : undefined

  const orphan = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined

  if (!selection && !orphan)
    throw new Error(
      `Skill "${name}" is not installed in this ${user ? 'profile' : 'project'}.`,
    )

  const pin = selection ? lockedPin(state, name, selection) : orphan!

  const current = selection
    ? syncHosts({
        name,
        selection,
        pin,
        active,
        profile: manifest !== undefined,
      }).hosts
    : []

  const remaining = remainingHosts(name, selection, current, options.hosts)

  const dirsOf = (ids: readonly SkillHost[] | undefined) =>
    new Set(
      registry
        .filter(({ id }) => ids?.includes(id))
        .flatMap((host) => skillDirs(host, options.scope)),
    )

  const keptDirs = dirsOf(remaining)
  const removedDirs = dirsOf(options.hosts)

  const candidates = copyCandidates(scope, options.scope, name, pin, current)

  const pinFor = (
    copy: Copy,
  ): Pick<SkillPin, 'source' | 'revision' | 'sha256'> =>
    copy.recorded ? copyPin(pin, copy.recorded) : pin

  const owned = (copy: Copy) =>
    checkObsolete(copy.destination, pinFor(copy), user ? scope : undefined, {
      legacySource: raw.pins[name]?.source,
      catalogRoot:
        user && selection ? selectionRoot(scope, selection) : undefined,
    })

  const copies: Copy[] = []
  const messages: string[] = []

  for (const copy of candidates) {
    if (keptDirs.has(copy.dir)) {
      if (removedDirs.has(copy.dir) && stat(copy.destination))
        messages.push(
          `Kept skill copy at ${portablePath(copy.destination)} because other selected hosts read it.`,
        )

      continue
    }

    if (!stat(copy.destination)) continue

    if (owned(copy)) {
      copies.push(copy)
      continue
    }

    if (editedCopy(copy.destination, user))
      throw new Error(localEditsMessage(copy.destination, 'removing the skill'))

    messages.push(
      `Left skill copy at ${portablePath(copy.destination)} because Atlas could not verify its ownership.`,
    )
  }

  const selections = { ...state.selections }
  const pins = { ...state.pins }

  if (remaining === undefined) {
    delete selections[name]
    delete pins[name]
  } else {
    selections[name] = {
      ...selection!,
      hosts: [...remaining].sort(),
      ...(user ? { fixedHosts: true as const } : {}),
    }

    pins[name] = {
      ...pin,
      paths: pin.paths?.filter(({ requested }) =>
        keptDirs.has(dirname(requested)),
      ),
    }
  }

  const summary =
    remaining === undefined
      ? `Removed skill ${name} from its selection and lock.`
      : `Removed ${options.hosts!.join(', ')} from skill ${name}. It stays selected for ${remaining.join(', ')}.`

  return {
    state: { selections, pins },
    copies,
    messages,
    summary,
    owned,
  }
}

// The hosts that keep the selection, or undefined when the whole skill goes.
// Explicit personal hosts and project hosts are recorded in the selection. A
// personal selection without them follows the active hosts.
function remainingHosts(
  name: string,
  selection: SkillSelection | undefined,
  current: SkillHost[],
  removed: SkillHost[] | undefined,
): SkillHost[] | undefined {
  if (removed === undefined) return undefined

  if (!selection)
    throw new Error(
      `Skill "${name}" has no selection. Run the command without --host to remove its records.`,
    )

  const base =
    selection.fixedHosts || selection.hosts.length > 0
      ? selection.hosts
      : current

  const unknown = removed.filter((host) => !base.includes(host))

  if (unknown.length > 0)
    throw new Error(
      `Skill "${name}" is not selected for ${unknown.join(', ')}. Its hosts are ${base.join(', ') || 'none'}.`,
    )

  const remaining = base.filter((host) => !removed.includes(host))

  return remaining.length === 0 ? undefined : remaining
}

// The recorded copies and the copies sync would install now, by destination.
function copyCandidates(
  scope: PathValue,
  scopeType: SkillScope,
  name: string,
  pin: SkillPin,
  current: SkillHost[],
): Copy[] {
  const copies = new Map<string, Copy>()

  for (const path of pin.paths ?? []) {
    const route = decodeRoute(scope, scopeType, name, path)

    copies.set(route.destination, {
      ...route,
      dir: dirname(path.requested),
      recorded: path,
    })
  }

  for (const dir of coverSkillDirs(current, scopeType)) {
    const route = skillRoute(scope, scopeType, join(scope.written, dir, name))

    if (!copies.has(route.destination))
      copies.set(route.destination, { ...route, dir })
  }

  return [...copies.values()]
}

// Sync refuses an edited Atlas copy, and removal refuses it with the same advice.
function editedCopy(destination: string, user: boolean): boolean {
  try {
    return hasLocalEdits(destination, user)
  } catch (error) {
    if (
      error instanceof UnsupportedSkillResource ||
      error instanceof SyntaxError
    )
      return false

    throw error
  }
}
