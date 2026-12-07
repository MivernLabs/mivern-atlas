import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { statSync } from 'node:fs'
import {
  tryPathValue,
  inside,
  pathValue,
  contains,
  portablePath,
} from '../files/index.ts'
import {
  codexGuidanceNames,
  hosts,
  type HostId,
  type RegisteredHost,
} from './registry.ts'

export type Scope = 'project' | 'user'

export const allHosts = hosts.map(({ id }) => id)

export function isHostId(value: unknown): value is HostId {
  return allHosts.some((id) => id === value)
}

export function userHome(home?: string): string {
  return resolve(home ?? homedir())
}

type HostHome = { location: string; ignored?: string }

function configuredHome(
  home: string,
  override: string | undefined,
  variable: 'CODEX_HOME' | 'COPILOT_HOME',
  fallback: string,
): HostHome {
  const defaultHome = join(home, fallback)
  const configured = process.env[variable]

  if (!configured) return { location: defaultHome }

  const location = resolve(
    override === undefined ? process.cwd() : home,
    configured,
  )

  if (override === undefined) return { location }

  // The spelled override may sit under either form of the home. Check the
  // spelling first, so an outside override is ignored even when it cannot be resolved.
  const root = tryPathValue(home)

  const outsideHome =
    !inside(home, location) &&
    (root === undefined || !inside(root.resolved, location))

  if (outsideHome) {
    const reason =
      tryPathValue(location) === undefined
        ? 'cannot be resolved and is outside'
        : undefined

    return {
      location: defaultHome,
      ignored:
        reason &&
        `Ignored ${variable} ${portablePath(location)} because it ${reason} the selected home.`,
    }
  }

  // An override inside the home that cannot be resolved stops the command with its error, as before.
  const target = pathValue(location)

  // Existing override links can also point outside a disposable --home.
  return contains(root ?? pathValue(home), target)
    ? { location }
    : { location: defaultHome }
}

// Overrides Atlas ignored because they cannot be resolved, for the given hosts.
export function ignoredHostHomes(
  home: string,
  override: string | undefined,
  ids: readonly HostId[],
): string[] {
  const homes = [
    ['codex', 'CODEX_HOME', '.codex'],
    ['copilot', 'COPILOT_HOME', '.copilot'],
  ] as const

  // Only hosts in use are resolved, so a broken setting for another host changes nothing.
  return homes.flatMap(([id, variable, fallback]) => {
    if (!ids.includes(id)) return []

    const { ignored } = configuredHome(home, override, variable, fallback)

    return ignored === undefined ? [] : [ignored]
  })
}

export function codexHome(home: string, override?: string): string {
  return configuredHome(home, override, 'CODEX_HOME', '.codex').location
}

export function copilotHome(home: string, override?: string): string {
  return configuredHome(home, override, 'COPILOT_HOME', '.copilot').location
}

export function skillDirs(host: RegisteredHost, scope: Scope) {
  return scope === 'user' ? host.userSkillDirs : host.projectSkillDirs
}

export function coverSkillDirs(ids: readonly HostId[], scope: Scope): string[] {
  const choices = hosts
    .filter(({ id }) => ids.includes(id))
    .map((host) => skillDirs(host, scope))

  const dirs = [
    ...new Set(['.agents/skills', '.claude/skills', ...choices.flat()]),
  ].filter((dir) => choices.some((options) => options.includes(dir)))

  // Each scope has only a handful of candidate directories. Try combinations
  // by size, visiting the preferred shared paths first at each size.
  function cover(
    size: number,
    start = 0,
    chosen: string[] = [],
  ): string[] | undefined {
    if (size === 0) {
      return choices.every((options) =>
        chosen.some((dir) => options.includes(dir)),
      )
        ? chosen
        : undefined
    }

    for (let i = start; i <= dirs.length - size; i++) {
      const result = cover(size - 1, i + 1, [...chosen, dirs[i]!])

      if (result) return result
    }
  }

  for (let size = 0; size < dirs.length; size++) {
    const result = cover(size)

    if (result) return result
  }

  return dirs
}

export function codexInstructionPaths(
  directory: string,
): readonly [string, string] {
  const [override, normal] = codexGuidanceNames

  return [join(directory, override), join(directory, normal)]
}

export function selectCodexInstructions<T>(
  directory: string,
  inspect: (path: string) => T | undefined,
  fallbacks: readonly string[] = [],
): T | undefined {
  const candidates = [
    ...codexInstructionPaths(directory),
    ...fallbacks.map((name) => join(directory, name)),
  ]

  for (const path of new Set(candidates)) {
    const entry = inspect(path)

    if (entry !== undefined) return entry
  }

  return undefined
}

export function activeCodexInstructions(directory: string): string {
  return (
    selectCodexInstructions(directory, (path) =>
      statSync(path, { throwIfNoEntry: false })?.isFile() ? path : undefined,
    ) ?? codexInstructionPaths(directory)[1]
  )
}

export function userInstruction(
  host: RegisteredHost,
  home: string,
  override?: string,
): string | undefined {
  if (host.id === 'codex') {
    const [preferred, fallback] = codexInstructionPaths(
      codexHome(home, override),
    )

    const entry = statSync(preferred, { throwIfNoEntry: false })

    return entry && (!entry.isFile() || entry.size > 0) ? preferred : fallback
  }

  if (host.id === 'copilot') {
    return join(copilotHome(home, override), 'copilot-instructions.md')
  }

  return host.userInstruction === undefined
    ? undefined
    : join(home, host.userInstruction)
}

export function legacyCodexSkillDirs(
  home: string,
  override?: string,
): string[] {
  return [
    join(home, '.codex', 'skills'),
    join(codexHome(home, override), 'skills'),
  ]
}
