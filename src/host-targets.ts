import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { hosts, type HostId, type RegisteredHost } from "./hosts.ts";

export type Scope = "project" | "user";
export const registry: readonly RegisteredHost[] = hosts;
export const allHosts = hosts.map(({ id }) => id);

export function isHostId(value: unknown): value is HostId {
  return allHosts.some((id) => id === value);
}

export function userHome(home?: string) {
  return resolve(home ?? homedir());
}

export function codexHome(home: string, override?: string) {
  const defaultHome = join(home, ".codex");
  const configured = process.env.CODEX_HOME;
  if (!configured) return defaultHome;
  const location = resolve(override === undefined ? process.cwd() : home, configured);
  const fromHome = relative(home, location);
  return override !== undefined && (isAbsolute(fromHome) || fromHome === ".." || fromHome.startsWith(`..${sep}`))
    ? defaultHome
    : location;
}

export function detectHosts(home: string, path: string, cwd = process.cwd(), override?: string): HostId[] {
  return registry.filter(({ id, detection }) =>
    detection.binaries?.some((bin) => path !== "" && Bun.which(bin, { PATH: path, cwd })) ||
    detection.paths?.some((dir) => isDirectory(join(home, dir))) ||
    (id === "codex" && isDirectory(codexHome(home, override)))
  ).map(({ id }) => id);
}

function isDirectory(path: string) {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

export function skillDirs(host: RegisteredHost, scope: Scope) {
  return scope === "user" ? host.userSkillDirs : host.projectSkillDirs;
}

export function coverSkillDirs(ids: readonly HostId[], scope: Scope): string[] {
  const choices = registry.filter(({ id }) => ids.includes(id)).map((host) => skillDirs(host, scope));
  const dirs = [...new Set([".agents/skills", ".claude/skills", ...choices.flat()])]
    .filter((dir) => choices.some((options) => options.includes(dir)));
  // Each scope has only a handful of candidate directories. Try combinations
  // by size, visiting the preferred shared paths first at each size.
  function cover(size: number, start = 0, chosen: string[] = []): string[] | undefined {
    if (size === 0) return choices.every((options) => chosen.some((dir) => options.includes(dir))) ? chosen : undefined;
    for (let i = start; i <= dirs.length - size; i++) {
      const result = cover(size - 1, i + 1, [...chosen, dirs[i]!]);
      if (result) return result;
    }
  }
  for (let size = 0; size < dirs.length; size++) {
    const result = cover(size);
    if (result) return result;
  }
  return dirs;
}

export function userInstruction(host: RegisteredHost, home: string, override?: string) {
  if (host.id === "codex") return join(codexHome(home, override), "AGENTS.md");
  return host.userInstruction === undefined ? undefined : join(home, host.userInstruction);
}

export function listHosts(scope: Scope, override?: string, path = process.env.PATH ?? "", cwd = process.cwd()) {
  const home = userHome(override);
  const detected = detectHosts(home, path, cwd, override);
  const covering = coverSkillDirs(scope === "project" ? allHosts : detected, scope);
  const claudeInDotDir = !statSync(join(cwd, "CLAUDE.md"), { throwIfNoEntry: false }) &&
    isDirectory(join(cwd, ".claude")) && statSync(join(cwd, ".claude", "CLAUDE.md"), { throwIfNoEntry: false })?.isFile();
  return registry.map((host) => ({
    id: host.id, name: host.name, checked: host.checked, detected: detected.includes(host.id),
    instructionFile: scope === "user" ? userInstruction(host, home, override) ?? null
      : host.id === "claude" ? (claudeInDotDir ? ".claude/CLAUDE.md" : "CLAUDE.md")
      : host.id === "gemini" ? "GEMINI.md" : "AGENTS.md",
    skillDirectory: scope === "user" && !detected.includes(host.id) ? null
      : skillDirs(host, scope).find((dir) => covering.includes(dir)) ?? null,
    notes: host.notes, docs: host.docs,
  }));
}

export function legacyCodexSkillDirs(home: string, override?: string) {
  return [join(home, ".codex", "skills"), join(codexHome(home, override), "skills")];
}
