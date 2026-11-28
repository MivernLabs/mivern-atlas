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

// Lists every host with the targets Atlas uses for it. Project guidance and
// skills target all hosts. Personal ones target the profile's hosts array when
// it is set, and the detected hosts otherwise.
export function listHosts(
  scope: Scope,
  options: {
    override?: string
    pinned?: readonly HostId[]
    path?: string
    cwd?: string
  } = {},
) {
  const { override, pinned, path = process.env.PATH ?? '' } = options
  const cwd = options.cwd ?? process.cwd()
  const home = userHome(override)
  const detected = detectHosts(home, path, cwd, override)
  const selected = scope === 'project' ? allHosts : (pinned ?? detected)
  const covering = coverSkillDirs(selected, scope)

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
    selected: selected.includes(host.id),
    // Atlas renders project guidance into AGENTS.md and checks the Claude
    // bridge. It leaves project GEMINI.md to the user.
    instructionFile:
      scope === 'user'
        ? (userInstruction(host, home, override) ?? null)
        : host.id === 'claude'
          ? claudeInDotDir
            ? '.claude/CLAUDE.md'
            : 'CLAUDE.md'
          : 'AGENTS.md',
    skillDirectory: selected.includes(host.id)
      ? (skillDirs(host, scope).find((dir) => covering.includes(dir)) ?? null)
      : null,
    notes:
      scope === 'user' && !host.userInstruction
        ? `Unsupported, skipped. ${host.notes}`
        : host.notes,
    docs: host.docs,
  }))
}
