import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { bundledSkills } from "../packs/catalog.generated.ts";
import { resolvePack } from "./catalog.ts";
import { isResourcePath, parseDescriptor } from "./descriptor.ts";
import { listGithubEntries, readGithubFile, readGithubText, resolveGithubCommit, type GithubSource } from "./github.ts";
import { packRequest, parseManifest, selectPack } from "./manifest.ts";
import { replaceFile, stat } from "./files.ts";
import { allHosts, coverSkillDirs, detectHosts, legacyCodexSkillDirs, registry, skillDirs, userHome } from "./host-targets.ts";

import { SkillState, selectionDigest, type Skill, type SkillFile, type SkillHost, type SkillScope, type SkillSelection, type SkillPin } from "./skill-state.ts";
export type { SkillHost, SkillScope } from "./skill-state.ts";
type Options = { scope: SkillScope; hosts?: SkillHost[] | "all"; dryRun?: boolean; name?: string; ref?: string; path?: string; home?: string };
const marker = ".atlas-skill.json";
const maxFiles = 256;
const maxBytes = 5 * 1024 * 1024;

function collectLocal(directory: string, installed = false) {
  const files: SkillFile[] = [];
  let bytes = 0;
  function visit(dir: string, prefix = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (installed && path === marker) continue;
      if (!isResourcePath(path) || path === marker || entry.name === ".git") {
        throw new Error(`Invalid skill resource "${path}".`);
      }
      const location = join(dir, entry.name);
      if (entry.isDirectory()) visit(location, path + "/");
      else {
        const info = stat(location);
        if (!info?.isFile()) throw new Error(`Skill resource "${path}" must be a regular file. Links are unsupported.`);
        bytes += info.size;
        if (files.length >= maxFiles || bytes > maxBytes) throw new Error("Skill exceeds 256 files or 5 MiB.");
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
  const text = new TextDecoder("utf-8", { fatal: true }).decode(root.bytes).replaceAll("\r\n", "\n");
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
    if (paths.has(file.path.toLowerCase())) throw new Error(`Skill has conflicting resource paths at "${file.path}".`);
    paths.add(file.path.toLowerCase());
    hash.update(JSON.stringify([file.path, process.platform !== "win32" && file.executable, file.bytes.length]) + "\n");
    hash.update(file.bytes);
  }
  return hash.digest("hex");
}

function verifyDestination(scope: string, base: string, create = false) {
  let directory = scope;
  for (const component of relative(scope, base).split(sep)) {
    directory = join(directory, component);
    const entry = stat(directory);
    if (entry && !entry.isDirectory()) throw new Error(`Skill destination "${directory}" must be a real directory.`);
    if (!entry && create) mkdirSync(directory);
  }
}

function planTarget(base: string, name: string, skill: Skill, sha256: string) {
  const target = join(base, name);
  const entry = stat(target);
  if (!entry) return { target, action: "install" } as const;
  const ownership = entry.isDirectory() ? stat(join(target, marker)) : undefined;
  if (!ownership?.isFile()) {
    if (entry.isDirectory() && !ownership) {
      try {
        if (digest(collectLocal(target)) === sha256) return { target, action: "adopt" } as const;
      } catch {
        // An unmanaged directory may contain resources Atlas cannot install.
      }
    }
    throw new Error(`An unmanaged skill exists at "${target}". Move it aside before installing with Atlas.`);
  }
  const installed = JSON.parse(readFileSync(join(target, marker), "utf8"));
  if (installed?.source !== skill.source) throw new Error(`"${target}" belongs to a different skill source.`);
  if (installed.sha256 !== digest(collectLocal(target, true))) {
    throw new Error(`"${target}" has local edits. Back it up before reinstalling.`);
  }
  const unchanged = installed.sha256 === sha256;
  if (!unchanged && skill.revision !== undefined && installed.revision === skill.revision) {
    throw new Error(`Skill "${name}" changed under the installed revision. Restore its contents or publish a new version.`);
  }
  return { target, action: unchanged && skill.revision === installed.revision ? "current" : "update" } as const;
}

function scopeDirectory(root: string, scope: SkillScope, home?: string) {
  return realpathSync(scope === "user" ? userHome(home) : root);
}

function planInstall(scope: string, scopeType: SkillScope, hosts: SkillHost[], name: string, skill: Skill, sha256: string) {
  const bases = coverSkillDirs(hosts, scopeType).map((dir) => join(scope, dir));
  const plan = bases.map((base) => {
    verifyDestination(scope, base);
    return planTarget(base, name, skill, sha256);
  });
  return { bases, summary: plan.map((item) => `${item.action}: ${item.target}`).join("\n") };
}

function applyInstall(scope: string, bases: string[], name: string, skill: Skill, sha256: string) {
  const ownership = JSON.stringify({ source: skill.source, revision: skill.revision, sha256 }) + "\n";
  for (const base of bases) {
    verifyDestination(scope, base, true);
    const item = planTarget(base, name, skill, sha256);
    if (item.action === "current") continue;
    if (item.action === "adopt") {
      replaceFile(join(item.target, marker), ownership);
      continue;
    }
    const temp = mkdtempSync(join(dirname(base), ".atlas-skill-"));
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
      if (planTarget(base, name, skill, sha256).action !== item.action) {
        throw new Error(`Skill destination "${item.target}" changed during installation. Rerun the command.`);
      }
      if (item.action === "update") {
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

export async function installSkill(root: string, request: string, options: Options) {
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
    const hosts = [...new Set([...(previous?.hosts ?? []), ...next.hosts])].sort();
    return { state, hosts, ...planInstall(scope, options.scope, hosts, name, skill, sha256) };
  }

  if (options.dryRun) return plan().summary;
  return ledger.withWrite(() => {
    const operation = plan();
    const { pin, text } = ledger.encode(skill, sha256, next);
    ledger.cache(pin, text);
    applyInstall(scope, operation.bases, name, skill, sha256);
    ledger.write({
      selections: { ...operation.state.selections, [name]: { ...next, hosts: operation.hosts } },
      pins: { ...operation.state.pins, [name]: pin },
    });
    return operation.summary;
  });
}

export async function prepareSkillSync(root: string, scopeType: SkillScope, home?: string, offline = false) {
  const scope = scopeDirectory(root, scopeType, home);
  const ledger = new SkillState(scope, scopeType);
  const state = ledger.read();
  const installs: ({ name: string; skill: Skill; sha256: string; pin: SkillPin; text: string } & ReturnType<typeof planInstall>)[] = [];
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
    installs.push({ name, skill, sha256, pin, text, ...planInstall(scope, scopeType, selection.hosts, name, skill, sha256) });
  }
  return {
    summary: installs.map((item) => item.summary).join("\n"),
    apply() {
      if (installs.length === 0) return;
      ledger.withWrite(() => {
        if (JSON.stringify(ledger.read()) !== JSON.stringify(state)) throw new Error("Skill selections changed during sync. Rerun the command.");
        for (const item of installs) {
          ledger.cache(item.pin, item.text);
          applyInstall(scope, item.bases, item.name, item.skill, item.sha256);
        }
      });
    },
  };
}

export function duplicateSkillDiagnostics(root: string, scope: SkillScope, home?: string) {
  const diagnostics: { ok: true; level: "warn"; file: string; message: string }[] = [];
  const scanned = new Map<string, string[]>();
  function names(path: string) {
    const cached = scanned.get(path);
    if (cached) return cached;
    const found = stat(path)?.isDirectory() ? readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && stat(join(path, entry.name, "SKILL.md"))?.isFile())
      .map(({ name }) => name).sort() : [];
    scanned.set(path, found);
    return found;
  }

  for (const host of registry) {
    const paths = [
      ...[...skillDirs(host, scope), ...(host.additionalSkillDirs?.[scope] ?? [])].map((dir) => join(root, dir)),
      ...(host.id === "codex" && scope === "user" ? legacyCodexSkillDirs(root, home) : []),
    ];
    const byName = new Map<string, string[]>();
    for (const path of new Set(paths)) {
      for (const name of names(path)) {
        const locations = byName.get(name) ?? [];
        locations.push(path);
        byName.set(name, locations);
      }
    }
    for (const [name, locations] of byName) {
      if (locations.length < 2) continue;
      diagnostics.push({ ok: true, level: "warn", file: locations[0]!,
        message: `${host.name} can read duplicate copies of skill "${name}" from ${locations.join(", ")}.` });
    }
  }
  return diagnostics;
}
