import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { hosts, type HostId, type RegisteredHost } from './hosts.ts'

import { contains, inside, pathValue, tryPathValue } from './files/index.ts'

export type Scope = 'project' | 'user'

export const allHosts = hosts.map(({ id }) => id)

export function isHostId(value: unknown): value is HostId {
  return allHosts.some((id) => id === value)
}

export function userHome(home?: string) {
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
  if (
    !inside(home, location) &&
    (root === undefined || !inside(root.resolved, location))
  ) {
    const reason =
      tryPathValue(location) === undefined
        ? 'cannot be resolved and is outside'
        : undefined
    return {
      location: defaultHome,
      ignored:
        reason &&
        `Ignored ${variable} ${location} because it ${reason} the selected home.`,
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
) {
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

export function codexHome(home: string, override?: string) {
  return configuredHome(home, override, 'CODEX_HOME', '.codex').location
}

export function copilotHome(home: string, override?: string) {
  return configuredHome(home, override, 'COPILOT_HOME', '.copilot').location
}

export function detectHosts(
  home: string,
  path: string,
  cwd = process.cwd(),
  override?: string,
): HostId[] {
  return (hosts as readonly RegisteredHost[])
    .filter(
      ({ id, detection }) =>
        detection.binaries?.some(
          (bin) => path !== '' && Bun.which(bin, { PATH: path, cwd }),
        ) ||
        detection.paths?.some((dir) => isDirectory(join(home, dir))) ||
        (id === 'codex' && isDirectory(codexHome(home, override))) ||
        (id === 'copilot' && isDirectory(copilotHome(home, override))),
    )
    .map(({ id }) => id)
}

function isDirectory(path: string) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false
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
    if (size === 0)
      return choices.every((options) =>
        chosen.some((dir) => options.includes(dir)),
      )
        ? chosen
        : undefined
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

export function activeCodexInstructions(directory: string) {
  const preferred = join(directory, 'AGENTS.override.md')
  const entry = statSync(preferred, { throwIfNoEntry: false })
  return entry && (!entry.isFile() || entry.size > 0)
    ? preferred
    : join(directory, 'AGENTS.md')
}

export function userInstruction(
  host: RegisteredHost,
  home: string,
  override?: string,
) {
  if (host.id === 'codex')
    return activeCodexInstructions(codexHome(home, override))
  if (host.id === 'copilot')
    return join(copilotHome(home, override), 'copilot-instructions.md')
  return host.userInstruction === undefined
    ? undefined
    : join(home, host.userInstruction)
}

export function listHosts(
  scope: Scope,
  override?: string,
  path = process.env.PATH ?? '',
  cwd = process.cwd(),
) {
  const home = userHome(override)
  const detected = detectHosts(home, path, cwd, override)
  const covering = coverSkillDirs(
    scope === 'project' ? allHosts : detected,
    scope,
  )
  const claudeInDotDir =
    !statSync(join(cwd, 'CLAUDE.md'), { throwIfNoEntry: false }) &&
    isDirectory(join(cwd, '.claude')) &&
    statSync(join(cwd, '.claude', 'CLAUDE.md'), {
      throwIfNoEntry: false,
    })?.isFile()
  return (hosts as readonly RegisteredHost[]).map((host) => ({
    id: host.id,
    name: host.name,
    checked: host.checked,
    detected: detected.includes(host.id),
    instructionFile:
      scope === 'user'
        ? (userInstruction(host, home, override) ?? null)
        : host.id === 'claude'
          ? claudeInDotDir
            ? '.claude/CLAUDE.md'
            : 'CLAUDE.md'
          : host.id === 'gemini'
            ? 'GEMINI.md'
            : 'AGENTS.md',
    skillDirectory:
      scope === 'user' && !detected.includes(host.id)
        ? null
        : (skillDirs(host, scope).find((dir) => covering.includes(dir)) ??
          null),
    notes:
      scope === 'user' && !host.userInstruction
        ? `Unsupported, skipped. ${host.notes}`
        : host.notes,
    docs: host.docs,
  }))
}

export function legacyCodexSkillDirs(home: string, override?: string) {
  return [
    join(home, '.codex', 'skills'),
    join(codexHome(home, override), 'skills'),
  ]
}
