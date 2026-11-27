import { join } from 'node:path'
import { statSync } from 'node:fs'
import { type HostId, hosts, type RegisteredHost } from './registry.ts'
import {
  codexHome,
  copilotHome,
  type Scope,
  userHome,
  coverSkillDirs,
  allHosts,
  userInstruction,
  skillDirs,
} from './targets.ts'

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
