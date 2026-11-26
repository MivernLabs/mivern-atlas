import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { bundledSkills } from "../packs/catalog.generated.ts";
import { resolvePack } from "./catalog.ts";
import { isResourcePath, parseDescriptor } from "./descriptor.ts";
import { listGithubEntries, readGithubFile, readGithubText, resolveGithubCommit, type GithubSource } from "./github.ts";
import { packRequest, parseManifest, selectPack } from "./manifest.ts";
import { inside, replaceFile, stat, UnsafeDestination, writePath } from "./files.ts";
import { allHosts, copilotHome, coverSkillDirs, detectHosts, legacyCodexSkillDirs, skillDirs, userHome } from "./host-targets.ts";

import { hosts, type RegisteredHost } from "./hosts.ts";
import { exchangeDirectories } from "./directory-exchange.ts";
import type { Diagnostic } from "./project.ts";
import { SkillState, selectionDigest, type Skill, type SkillFile, type SkillHost, type SkillScope, type SkillSelection, type SkillPin } from "./skill-state.ts";
export type { SkillHost, SkillScope } from "./skill-state.ts";
type Options = { scope: SkillScope; hosts?: SkillHost[] | "all"; dryRun?: boolean; name?: string; ref?: string; path?: string; home?: string };
const marker = ".atlas-skill.json";
const maxFiles = 256;
const maxBytes = 5 * 1024 * 1024;

class UnsupportedSkillResource extends Error {}
class HardLinkedResource extends UnsupportedSkillResource {}

function collectLocal(directory: string, installed = false, user = false) {
  const files: SkillFile[] = [];
  let bytes = 0;
  function visit(dir: string, prefix = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (installed && path === marker) continue;
      if (!isResourcePath(path) || path === marker || entry.name === ".git") {
        throw new UnsupportedSkillResource(`Invalid skill resource "${path}".`);
      }
      const location = join(dir, entry.name);
      if (entry.isDirectory()) visit(location, path + "/");
      else {
        const info = stat(location);
        if (!info?.isFile()) throw new UnsupportedSkillResource(`Skill resource "${path}" must be a regular file. Links are unsupported.`);
        if (user && info.nlink > 1) throw new HardLinkedResource(`Skill resource "${location}" has multiple hard links. Replace it with a standalone file.`);
        bytes += info.size;
        if (files.length >= maxFiles || bytes > maxBytes) throw new UnsupportedSkillResource("Skill exceeds 256 files or 5 MiB.");
        files.push({ path, bytes: readFileSync(location), executable: process.platform !== "win32" && (info.mode & 0o111) !== 0 });
      }
    }
  }
  if (!stat(directory)?.isDirectory()) throw new Error(`Skill directory "${directory}" must be a real directory.`);
  visit(directory);
  return files;
}

async function collectGithub(source: GithubSource, commit: string, directory: string) {
  const files: SkillFile[] = [];
  let bytes = 0;
  async function visit(dir: string, prefix = "") {
    for (const entry of await listGithubEntries(source, commit, dir)) {
      const path = prefix + entry.name;
      if (!isResourcePath(path) || path === marker || entry.name === ".git") {
        throw new Error(`Invalid GitHub skill resource "${path}".`);
      }
      const location = `${dir}/${entry.name}`;
      if (entry.type === "dir") await visit(location, path + "/");
      else if (entry.type === "file") {
        if (files.length >= maxFiles) throw new Error("Skill exceeds 256 files.");
        const content = await readGithubFile(source, commit, location);
        bytes += content.length;
        if (bytes > maxBytes) throw new Error("Skill exceeds 5 MiB.");
        files.push({ path, bytes: content, executable: false });
      } else {
        throw new Error(`GitHub skill resource "${path}" must be a regular file or directory. Links are unsupported.`);
      }
    }
  }
  await visit(directory);
  return files;
}

function selectResource<T extends { path: string }>(resources: readonly T[], name?: string): T {
  const matches = name === undefined ? resources : resources.filter((resource) => basename(resource.path) === name);
  const match = matches[0];
  if (!match) throw new Error(name ? `This pack has no skill named "${name}".` : "This pack has no skills at the selected version.");
  if (matches.length !== 1) throw new Error(`Select one skill with --name. Available: ${resources.map((item) => basename(item.path)).join(", ")}.`);
  return match;
}

function readProjectManifest(root: string) {
  const candidates = [join(root, "atlas.json"), join(root, ".atlas", "atlas.json")].filter((path) => stat(path));
  const file = candidates[0];
  if (candidates.length > 1) throw new Error("Reconcile root and legacy atlas.json before selecting a skill.");
  if (!file) return undefined;
  if (!stat(file)?.isFile()) throw new Error("atlas.json must be a regular file.");
  return parseManifest(readFileSync(file, "utf8"), "atlas.json");
}

async function loadSkill(root: string, request: string, options: Options): Promise<Skill> {
  if (request.startsWith("https://")) {
    if (!options.ref || !options.path || !isResourcePath(options.path)) {
      throw new Error("For a GitHub skill, provide --ref and --path to its skill directory.");
    }
    const source = { repo: request, ref: options.ref };
    const commit = await resolveGithubCommit(source);
    return { files: await collectGithub(source, commit, options.path), source: `github:${request}:${options.path}`, revision: commit };
  }
  if (options.ref !== undefined || options.path !== undefined) throw new Error("--ref and --path apply to direct GitHub skill sources.");
  if (request.startsWith(".") || isAbsolute(request)) {
    const path = resolve(root, request);
    const sourcePath = options.scope === "project" ? relative(root, path).split(sep).join("/") || "." : path;
    return { files: collectLocal(path), source: `path:${sourcePath}` };
  }

  const { name, version } = packRequest(request);
  const manifest = readProjectManifest(root);
  const pinned = manifest && Object.hasOwn(manifest.packs, name) ? manifest.packs[name] : undefined;
  if (!name.includes("/")) {
    const pack = resolvePack(name, version ?? (typeof pinned === "string" ? pinned : undefined));
    const entry = selectResource(bundledSkills.filter((skill) => skill.pack === pack.name && skill.version === pack.version), options.name);
    return {
      source: `atlas:${name}/skills/${basename(entry.path)}`, revision: pack.version,
      files: entry.files.map((file) => ({ path: file.path, bytes: Buffer.from(file.data, "base64"), executable: file.executable })),
    };
  }

  const [alias, packName] = name.split("/");
  if (!alias || !packName || !manifest?.sources || !Object.hasOwn(manifest.sources, alias)) {
    throw new Error(`Configure the source for "${name}" in the project's atlas.json.`);
  }
  const source = manifest.sources[alias]!;
  const pinnedVersion = typeof pinned === "string" ? pinned : pinned?.version;
  const selected = version ?? pinnedVersion ?? (await selectPack(root, manifest.sources, name)).pack.version;
  const descriptorPath = `${packName}/${selected}.json`;
  const raw = typeof source === "string"
    ? readFileSync(resolve(root, source, descriptorPath), "utf8")
    : await readGithubText(source, source.ref, descriptorPath);
  const descriptor = parseDescriptor(raw, descriptorPath);
  if (descriptor.name !== packName || descriptor.version !== selected) throw new Error(`Identity mismatch in ${descriptorPath}.`);
  const skill = selectResource(descriptor.resources.filter((resource) => resource.kind === "skill"), options.name);
  if (typeof source !== "string") {
    return {
      files: await collectGithub(source, source.ref, `${packName}/${skill.path}`),
      source: `github:${source.repo}:${source.path ?? ""}:${packName}/${skill.path}`,
      revision: `${selected}@${source.ref}`,
    };
  }
  const pack = realpathSync(resolve(root, source, packName));
  const directory = join(pack, skill.path);
  const relativeDirectory = relative(pack, realpathSync(directory));
  if (relativeDirectory === ".." || relativeDirectory.startsWith(`..${sep}`) || isAbsolute(relativeDirectory)) {
    throw new Error("Skill directory must be inside its pack directory.");
  }
  return { files: collectLocal(directory), source: `catalog:${source}:${packName}/${skill.path}`, revision: selected };
}

function skillName(files: SkillFile[]) {
  const root = files.find((file) => file.path === "SKILL.md");
  if (!root) throw new Error("The skill directory is missing SKILL.md.");
  return declaredSkillName(root.bytes);
}

function declaredSkillName(bytes: Uint8Array) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replaceAll("\r\n", "\n");
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];
  if (frontmatter === undefined) throw new Error("SKILL.md must start with YAML frontmatter.");
  const value = Bun.YAML.parse(frontmatter);
  if (!value || typeof value !== "object" || !("name" in value) || !("description" in value) ||
      typeof value.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name) || value.name.length > 64 ||
      typeof value.description !== "string" || !value.description.trim()) {
    throw new Error("SKILL.md needs a lowercase skill name and a nonempty description.");
  }
  return value.name;
}

function digest(files: SkillFile[]) {
  const paths = new Set<string>();
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (paths.has(file.path.toLowerCase())) throw new UnsupportedSkillResource(`Skill has conflicting resource paths at "${file.path}".`);
    paths.add(file.path.toLowerCase());
    hash.update(JSON.stringify([file.path, process.platform !== "win32" && file.executable, file.bytes.length]) + "\n");
    hash.update(file.bytes);
  }
  return hash.digest("hex");
}

function destinationBase(scope: string, scopeType: SkillScope, base: string) {
  const destination = writePath(scope, base, scopeType === "user");
  const entry = stat(destination);
  if (entry && !entry.isDirectory()) throw new Error(`Skill destination "${base}" must be a real directory.`);
  return destination;
}

function planTarget(base: string, name: string, skill: Skill, sha256: string, user: boolean, restored?: string) {
  const target = join(base, name);
  const existing = restored ?? target;
  const entry = stat(existing);
  if (!entry) return { target, action: "install" } as const;
  const ownership = entry.isDirectory() ? stat(join(existing, marker)) : undefined;
  if (!ownership?.isFile()) {
    if (entry.isDirectory() && !ownership) {
      try {
        if (digest(collectLocal(existing, false, user)) === sha256) return { target, action: "adopt" } as const;
      } catch (error) {
        if (!(error instanceof UnsupportedSkillResource)) {
          throw new Error(`Cannot check unmanaged skill "${target}": ${errorMessage(error)}`, { cause: error });
        }
        if (user && error instanceof HardLinkedResource) throw error;
      }
    }
    throw new Error(`An unmanaged skill exists at "${target}". Move it aside before installing with Atlas.`);
  }
  if (user && ownership.nlink > 1) throw new Error(`Skill ownership file at "${target}" has multiple hard links. Replace it with a standalone file.`);
  const installed = JSON.parse(readFileSync(join(existing, marker), "utf8"));
  if (installed?.source !== skill.source) throw new Error(`"${target}" belongs to a different skill source.`);
  if (installed.sha256 !== digest(collectLocal(existing, true, user))) {
    throw new Error(`"${target}" has local edits. Back it up before reinstalling.`);
  }
  const unchanged = installed.sha256 === sha256;
  if (!unchanged && skill.revision !== undefined && installed.revision === skill.revision) {
    throw new Error(`Skill "${name}" changed under the installed revision. Restore its contents or publish a new version.`);
  }
  return { target, action: unchanged && skill.revision === installed.revision ? "current" : "update" } as const;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function scopeDirectory(root: string, scope: SkillScope, home?: string) {
  return realpathSync(scope === "user" ? userHome(home) : root);
}

function knownBases(scope: string, scopeType: SkillScope) {
  const bases = new Set<string>();
  for (const dir of new Set(hosts.flatMap((host) => [...skillDirs(host, scopeType)]))) {
    const path = join(scope, dir);
    let entry;
    try {
      entry = stat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error;
      continue;
    }
    if (!entry?.isDirectory() && !(scopeType === "user" && entry?.isSymbolicLink())) continue;
    // Other hosts can have their own linked directories. Only inspect the
    // directories Atlas can safely manage in this scope.
    let base: string;
    try {
      base = destinationBase(scope, scopeType, path);
    } catch (error) {
      if (!(error instanceof UnsafeDestination)) throw error;
      continue;
    }
    bases.add(base);
  }
  return [...bases];
}

const stagingPrefix = ".atlas-staging-";
const stagingName = /^\.atlas-staging-([a-z0-9]+(?:-[a-z0-9]+)*)\.[a-zA-Z0-9]+$/;

type Recovery = { staging: string; backup?: string; target?: string };

function ownershipAt(target: string) {
  const path = join(target, marker);
  if (!stat(target)?.isDirectory() || !stat(path)?.isFile()) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as { source?: string; sha256?: string } | null;
}

function verifiedCopy(target: string, sha256: string | undefined, user: boolean) {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return false;
  try {
    return digest(collectLocal(target, true, user)) === sha256;
  } catch (error) {
    if (error instanceof UnsupportedSkillResource) return false;
    throw error;
  }
}

function planRecovery(bases: string[], user: boolean) {
  const entries: Recovery[] = [];
  for (const base of bases) {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(stagingPrefix)) continue;
      const staging = join(base, entry.name);
      const backup = join(staging, "previous");
      if (!stat(backup)) {
        entries.push({ staging });
        continue;
      }
      const name = stagingName.exec(entry.name)?.[1];
      const installed = ownershipAt(backup);
      if (!name || !installed?.source || !verifiedCopy(backup, installed.sha256, user)) {
        throw new Error(`Cannot verify interrupted skill backup ${backup}. Move it aside before running Atlas.`);
      }
      const target = join(base, name);
      if (stat(target)) {
        const published = ownershipAt(target);
        if (published?.source !== installed.source || !verifiedCopy(target, published.sha256, user)) {
          throw new Error(`Cannot clean interrupted skill backup ${backup}. Inspect it alongside ${target} and move the backup aside.`);
        }
        entries.push({ staging });
      } else {
        if (entries.some((entry) => entry.target === target)) {
          throw new Error(`Multiple interrupted backups exist for ${target}. Restore the intended copy before running Atlas.`);
        }
        entries.push({ staging, backup, target });
      }
    }
  }
  return entries;
}

function recoveryMessage({ staging, target }: Recovery, dryRun: boolean) {
  return target ? `${dryRun ? "Would restore" : "Restored"} interrupted skill backup to ${target}.`
    : `${dryRun ? "Would clean" : "Cleaned"} stale skill staging directory ${staging}.`;
}

function recoverSkills(recoveries: Recovery[]) {
  return recoveries.map((entry) => {
    if (entry.backup && entry.target) {
      if (stat(entry.target)) throw new Error(`${entry.target} appeared during skill recovery. Rerun the command.`);
      renameSync(entry.backup, entry.target);
    }
    rmSync(entry.staging, { recursive: true });
    return recoveryMessage(entry, false);
  });
}

function planInstall(scope: string, scopeType: SkillScope, selected: SkillHost[], name: string, skill: Skill, sha256: string, recoveries: Recovery[]) {
  const dirs = coverSkillDirs(selected, scopeType);
  const bases = dirs.map((dir) => destinationBase(scope, scopeType, join(scope, dir)));
  const summary = bases.map((base, index) => {
    const requested = join(scope, dirs[index]!);
    const target = join(base, name);
    const backup = recoveries.find((entry) => entry.target === target)?.backup;
    const { action } = planTarget(base, name, skill, sha256, scopeType === "user", backup);
    return `${action}: ${requested === base ? target : `${join(requested, name)} -> ${target}`}`;
  }).join("\n");
  return { bases: [...new Set(bases)], summary };
}

type BeforeSkillPublish = (staged: string, target: string) => void;

function applyInstall(scopeType: SkillScope, bases: string[], name: string, skill: Skill, sha256: string, beforePublish?: BeforeSkillPublish) {
  const ownership = JSON.stringify({ source: skill.source, revision: skill.revision, sha256 }) + "\n";
  for (const base of bases) {
    mkdirSync(base, { recursive: true });
    const item = planTarget(base, name, skill, sha256, scopeType === "user");
    if (item.action === "current") continue;
    if (item.action === "adopt") {
      replaceFile(join(item.target, marker), ownership);
      continue;
    }
    const temp = mkdtempSync(join(base, `${stagingPrefix}${name}.`));
    const staged = join(temp, "staged");
    const backup = join(temp, "previous");
    let moved = false;
    try {
      mkdirSync(staged);
      for (const file of skill.files) {
        const target = join(staged, file.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.bytes, { mode: file.executable ? 0o755 : 0o644 });
        if (process.platform !== "win32" && file.executable) chmodSync(target, 0o755);
      }
      writeFileSync(join(staged, marker), ownership);
      beforePublish?.(staged, item.target);
      if (planTarget(base, name, skill, sha256, scopeType === "user").action !== item.action) {
        throw new Error(`Skill destination "${item.target}" changed during installation. Rerun the command.`);
      }
      if (item.action === "update") {
        if (exchangeDirectories(staged, item.target)) continue;
        renameSync(item.target, backup);
        moved = true;
      }
      renameSync(staged, item.target);
      moved = false;
    } finally {
      if (moved) renameSync(backup, item.target);
      rmSync(temp, { recursive: true, force: true });
    }
  }
}

function removeObsolete(bases: string[], selected: string[], name: string, source: string, user: boolean) {
  const messages = [];
  for (const base of bases) {
    if (selected.includes(base)) continue;
    const target = join(base, name);
    let installed;
    try {
      installed = ownershipAt(target);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      messages.push(`Left obsolete skill copy at ${target} because its Atlas metadata has local edits.`);
      continue;
    }
    if (installed?.source !== source) continue;
    if (!verifiedCopy(target, installed.sha256, user)) {
      messages.push(`Left obsolete skill copy at ${target} because it has local edits.`);
      continue;
    }
    rmSync(target, { recursive: true });
    messages.push(`Removed obsolete skill copy at ${target}.`);
  }
  return messages;
}

function exactSelection(root: string, request: string, skill: Skill, options: Options, hosts: SkillHost[]): SkillSelection {
  const selection: SkillSelection = { request, hosts: [...new Set(hosts)].sort() };
  if (options.name !== undefined) selection.name = options.name;
  if (options.path !== undefined) selection.path = options.path;
  if (request.startsWith("https://")) {
    selection.ref = skill.revision;
  } else if (request.startsWith(".") || isAbsolute(request)) {
    const absolute = resolve(root, request);
    selection.request = options.scope === "user" ? absolute : "./" + relative(root, absolute).split(sep).join("/");
  } else {
    const { name } = packRequest(request);
    selection.request = `${name}@${skill.revision?.split("@")[0]}`;
    if (options.scope === "user" && name.includes("/")) selection.from = root;
  }
  return selection;
}

export async function installSkill(root: string, request: string, options: Options, beforePublish?: BeforeSkillPublish) {
  const scope = scopeDirectory(root, options.scope, options.home);
  const hosts = options.hosts === "all" ? allHosts : options.hosts ??
    (options.scope === "project" ? allHosts : detectHosts(userHome(options.home), process.env.PATH ?? "", root, options.home));
  if (hosts.length === 0) throw new Error("No user hosts detected. Run atlas hosts --scope user or select a host with --host.");
  const skill = await loadSkill(root, request, options);
  const name = skillName(skill.files);
  const sha256 = digest(skill.files);
  const ledger = new SkillState(scope, options.scope);
  const next = exactSelection(root, request, skill, options, hosts);

  function plan() {
    const state = ledger.read();
    const previous = Object.hasOwn(state.selections, name) ? state.selections[name] : undefined;
    const oldPin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined;
    if (oldPin && oldPin.source !== skill.source) throw new Error(`Skill "${name}" is already declared from a different source.`);
    if (oldPin && skill.revision !== undefined && oldPin.revision === skill.revision && oldPin.sha256 !== sha256) {
      throw new Error(`Skill "${name}" changed under the locked revision. Restore the content or publish a new version.`);
    }
    const selected = [...new Set([...(previous?.hosts ?? []), ...next.hosts])].sort();
    const existing = knownBases(scope, options.scope);
    const recoveries = planRecovery(existing, options.scope === "user");
    return { state, selected, existing, recoveries, ...planInstall(scope, options.scope, selected, name, skill, sha256, recoveries) };
  }

  if (options.dryRun) {
    const operation = plan();
    return [...operation.recoveries.map((entry) => recoveryMessage(entry, true)), operation.summary].join("\n");
  }
  return ledger.withWrite(() => {
    const operation = plan();
    const { pin, text } = ledger.encode(skill, sha256, next);
    const recovered = recoverSkills(operation.recoveries);
    ledger.cache(pin, text);
    applyInstall(options.scope, operation.bases, name, skill, sha256, beforePublish);
    const obsolete = removeObsolete(operation.existing, operation.bases, name, skill.source, options.scope === "user");
    ledger.write({
      selections: { ...operation.state.selections, [name]: { ...next, hosts: operation.selected } },
      pins: { ...operation.state.pins, [name]: pin },
    });
    return [...recovered, operation.summary, ...obsolete].join("\n");
  });
}

export async function prepareSkillSync(root: string, scopeType: SkillScope, home?: string, offline = false) {
  const scope = scopeDirectory(root, scopeType, home);
  const ledger = new SkillState(scope, scopeType);
  const state = ledger.read();
  const installs: { name: string; skill: Skill; sha256: string; pin: SkillPin; text: string; hosts: SkillHost[] }[] = [];
  for (const [name, selection] of Object.entries(state.selections)) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined;
    if (!pin || pin.selection !== selectionDigest(selection)) {
      throw new Error(`Missing or stale lock for skill "${name}". Rerun atlas skill add with its pinned source.`);
    }
    const cached = ledger.cached(pin);
    if (!cached && offline && pin.source.startsWith("github:")) {
      throw new Error(`No verified cached copy of skill "${name}". Run atlas sync online first.`);
    }
    const skill = cached ?? await loadSkill(scopeType === "user" ? selection.from ?? scope : root, selection.request, {
      scope: scopeType, hosts: selection.hosts, name: selection.name, ref: selection.ref, path: selection.path,
    });
    const sha256 = digest(skill.files);
    if (skillName(skill.files) !== name || skill.source !== pin.source || skill.revision !== pin.revision || sha256 !== pin.sha256) {
      throw new Error(`Skill "${name}" differs from its lock. Restore the pinned source or rerun atlas skill add to select a new version.`);
    }
    const { pin: fetched, text } = ledger.encode(skill, sha256, selection);
    if (fetched.cache !== pin.cache) throw new Error(`Skill "${name}" resources differ from the locked bundle.`);
    installs.push({ name, skill, sha256, pin, text, hosts: selection.hosts });
  }

  function plan() {
    const existing = knownBases(scope, scopeType);
    const recoveries = planRecovery(existing, scopeType === "user");
    const copies = installs.map((item) => ({
      ...item, ...planInstall(scope, scopeType, item.hosts, item.name, item.skill, item.sha256, recoveries),
    }));
    return { existing, recoveries, copies };
  }

  function validate() {
    if (JSON.stringify(ledger.read()) !== JSON.stringify(state)) {
      throw new Error("Skill selections changed during sync. Rerun the command.");
    }
    return plan();
  }

  return {
    get summary() {
      const preview = plan();
      return [...preview.recoveries.map((entry) => recoveryMessage(entry, true)),
        ...preview.copies.map((item) => item.summary)].join("\n");
    },
    withWrite<T>(action: () => Promise<T>) {
      return ledger.withWrite(action);
    },
    validate,
    apply(prepared: ReturnType<typeof plan>) {
      const recovered = recoverSkills(prepared.recoveries);
      for (const item of prepared.copies) {
        ledger.cache(item.pin, item.text);
        applyInstall(scopeType, item.bases, item.name, item.skill, item.sha256);
      }
      const obsolete = prepared.copies.flatMap((item) =>
        removeObsolete(prepared.existing, item.bases, item.name, item.skill.source, scopeType === "user"));
      return [...recovered, ...prepared.copies.map((item) => item.summary), ...obsolete].join("\n");
    },
  };
}

export function duplicateSkillDiagnostics(root: string, scope: SkillScope, selected: SkillHost[], home?: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const scanned = new Map<string, { name: string; file: string }[]>();
  const duplicates = new Map<string, { hosts: string[]; files: Set<string> }>();
  const label = (file: string) => inside(root, file) ? (scope === "user" ? "~/" : "") + relative(root, file) : file;

  function names(path: string) {
    if (!stat(path)) return [];
    const physical = realpathSync(path);
    const cached = scanned.get(physical);
    if (cached) return cached;
    const found = [];
    if (stat(physical)?.isDirectory()) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(stagingPrefix)) continue;
        const file = join(path, entry.name, "SKILL.md");
        const info = stat(file);
        if (!info) continue;
        if (!info.isFile()) {
          diagnostics.push({ ok: true, level: "warn", file: label(file), message: "Malformed skill metadata. SKILL.md must be a regular file." });
          continue;
        }
        const bytes = readFileSync(file);
        try {
          found.push({ name: declaredSkillName(bytes), file: label(file) });
        } catch (error) {
          diagnostics.push({ ok: true, level: "warn", file: label(file), message: `Malformed skill metadata. ${errorMessage(error)}` });
        }
      }
    }
    scanned.set(physical, found);
    return found;
  }

  for (const host of hosts as readonly RegisteredHost[]) {
    if (!selected.includes(host.id)) continue;
    const paths = [
      ...[...skillDirs(host, scope), ...(host.additionalSkillDirs?.[scope] ?? [])].map((dir) => join(root, dir)),
      ...(host.id === "codex" && scope === "user" ? legacyCodexSkillDirs(root, home) : []),
      ...(host.id === "copilot" && scope === "user" ? [join(copilotHome(root, home), "skills")] : []),
    ];
    const byName = new Map<string, Set<string>>();
    for (const path of new Set(paths)) {
      for (const { name, file } of names(path)) {
        const files = byName.get(name) ?? new Set<string>();
        files.add(file);
        byName.set(name, files);
      }
    }
    if (host.id === "amp" || host.id === "opencode") continue;
    for (const [name, files] of byName) {
      if (files.size < 2) continue;
      const copies = duplicates.get(name) ?? { hosts: [], files: new Set<string>() };
      copies.hosts.push(host.name);
      for (const file of files) copies.files.add(file);
      duplicates.set(name, copies);
    }
  }
  for (const [name, copies] of duplicates) {
    const [file, ...otherFiles] = [...copies.files].sort();
    diagnostics.push({ ok: true, level: "warn", file: file!,
      message: `${copies.hosts.join(", ")} can read duplicate copies of skill "${name}" from ${[file, ...otherFiles].join(", ")}.` });
  }
  return diagnostics;
}
