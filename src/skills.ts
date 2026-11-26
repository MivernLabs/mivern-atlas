import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { bundledSkills } from "../packs/catalog.generated.ts";
import { resolvePack } from "./catalog.ts";
import { isResourcePath, parseDescriptor } from "./descriptor.ts";
import { listGithubEntries, readGithubFile, readGithubText, resolveGithubCommit, type GithubSource } from "./github.ts";
import { packRequest, parseManifest, selectPack } from "./manifest.ts";
import { createFile, inside, readBytes, replaceFile, stat, UnsafeDestination, writePath } from "./files.ts";
import { DestinationPlan, hostWritePath } from "./destinations.ts";
import { allHosts, copilotHome, coverSkillDirs, detectHosts, legacyCodexSkillDirs, skillDirs, userHome } from "./host-targets.ts";

import { hosts, type RegisteredHost } from "./hosts.ts";
import { exchangeDirectories } from "./directory-exchange.ts";
import type { Diagnostic } from "./project.ts";
import { SkillState, installPath, selectionDigest, statePath, type InstallPath, type Skill, type SkillFile, type SkillHost, type SkillScope, type SkillSelection, type SkillPin } from "./skill-state.ts";
export type { SkillHost, SkillScope } from "./skill-state.ts";
type Options = { scope: SkillScope; hosts?: SkillHost[] | "all"; dryRun?: boolean; name?: string; ref?: string; path?: string; home?: string };
const marker = ".atlas-skill.json";
const maxFiles = 256;
const maxBytes = 5 * 1024 * 1024;

class UnsupportedSkillResource extends Error {}
class HardLinkedResource extends UnsupportedSkillResource {}

function collectLocal(directory: string, mode: "source" | "adopt" | "installed" = "source", user = false) {
  const files: SkillFile[] = [];
  let bytes = 0;
  function visit(dir: string, prefix = "") {
    const entries = readdirSync(dir, { withFileTypes: true });
    if (prefix && mode !== "source" && entries.length === 0) {
      throw new UnsupportedSkillResource(`Unexpected empty skill directory "${dir}".`);
    }
    for (const entry of entries) {
      const path = prefix + entry.name;
      if (mode === "installed" && path === marker) continue;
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
        if (digest(collectLocal(existing, "adopt", user)) === sha256) return { target, action: "adopt" } as const;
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
  if (installed.sha256 !== digest(collectLocal(existing, "installed", user))) {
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

const stagingPrefix = ".atlas-staging-";
const legacyStagingPrefix = ".atlas-skill-";
const transactionId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

type SkillRoute = { requested: string; destination: string };
type FileIdentity = { dev: number; ino: number };
type SkillTransaction = {
  name: string;
  route: InstallPath;
  staging: string;
  backup: string;
  identity?: FileIdentity;
  publication?: { identity: FileIdentity; source: string; sha256: string };
};
type Recovery = {
  record: string;
  transaction: SkillTransaction;
  route: SkillRoute;
  staging: string;
  backup?: string;
  published?: boolean;
};

function relativePath(root: string, path: string) {
  const stored = relative(root, path).split(sep).join("/");
  if (!statePath(stored)) throw new UnsafeDestination(`Cannot record skill destination ${path} inside ${root}.`);
  return stored;
}

function recordRoute(root: string, route: SkillRoute): InstallPath {
  return { requested: relativePath(root, route.requested), destination: relativePath(root, route.destination) };
}

function requestedBases(root: string, scope: SkillScope) {
  return [...new Set(hosts.flatMap((host) => [...skillDirs(host, scope)]))].map((dir) => join(root, dir));
}

function decodeRoute(root: string, scope: SkillScope, name: string, route: InstallPath): SkillRoute {
  const requested = join(root, route.requested);
  const destination = join(root, route.destination);
  if (basename(requested) !== name || basename(destination) !== name || !requestedBases(root, scope).includes(dirname(requested))) {
    throw new Error(`Invalid recorded path for skill "${name}": ${requested} -> ${destination}.`);
  }
  return { requested, destination };
}

function skillRoute(root: string, scope: SkillScope, requested: string) {
  const base = dirname(requested);
  const resolved = destinationBase(root, scope, base);
  const destination = join(resolved, basename(requested));
  if (stat(destination)?.isSymbolicLink()) {
    throw new UnsafeDestination(`Skill destination "${requested}" must be a real directory. Replace the link before running Atlas.`);
  }
  return { requested, destination };
}

function checkSkillRoute(root: string, scope: SkillScope, route: SkillRoute) {
  try {
    if (skillRoute(root, scope, route.requested).destination === route.destination) return;
  } catch (error) {
    throw new Error(`Skill destination "${route.requested}" changed during reconciliation. Rerun the command.`, { cause: error });
  }
  throw new Error(`Skill destination "${route.requested}" changed during reconciliation. Rerun the command.`);
}

function skillDestination(root: string, scope: SkillScope, route: SkillRoute, files: string[]) {
  const user = scope === "user";
  for (const file of files) {
    const requested = join(route.requested, file);
    const expected = join(route.destination, file);
    // Check both the host route and the exact physical location Atlas will write.
    const resolved = hostWritePath(root, requested, user);
    if (resolved !== expected) {
      throw new UnsafeDestination(`Skill resource ${requested} resolves to ${resolved} instead of ${expected}. Replace the link before running Atlas.`);
    }
  }
}

function ownershipAt(target: string, user: boolean) {
  const path = join(target, marker);
  const info = stat(target)?.isDirectory() ? stat(path) : undefined;
  if (!info || !info.isFile() || (user && info.nlink > 1)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as { source?: string; revision?: string; sha256?: string } | null;
}

function verifiedCopy(target: string, sha256: string | undefined, user: boolean) {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return false;
  try {
    return digest(collectLocal(target, "installed", user)) === sha256;
  } catch (error) {
    if (error instanceof UnsupportedSkillResource) return false;
    throw error;
  }
}

function transactionDirectory(root: string, scope: SkillScope) {
  const state = writePath(root, join(root, ".atlas"), scope === "user");
  const path = join(state, "skill-transactions");
  writePath(root, path, false);
  if (stat(path) && !stat(path)?.isDirectory()) throw new Error(`${path} must be a real directory.`);
  return path;
}

function transactionPaths(root: string, scope: SkillScope, route: SkillRoute, id: string) {
  const directory = transactionDirectory(root, scope);
  const staging = join(dirname(route.destination), `${stagingPrefix}${basename(route.destination)}.${id}`);
  return { record: join(directory, `${id}.json`), staging, backup: join(staging, "previous") };
}

function fileIdentity(path: string): FileIdentity | undefined {
  const info = stat(path);
  return info?.isDirectory() ? { dev: info.dev, ino: info.ino } : undefined;
}

function matchesIdentity(path: string, identity: FileIdentity | undefined) {
  const current = fileIdentity(path);
  return current !== undefined && current.dev === identity?.dev && current.ino === identity.ino;
}

function validIdentity(value: FileIdentity | undefined) {
  return Number.isInteger(value?.ino) && Number.isInteger(value?.dev);
}

function readTransaction(file: string): SkillTransaction {
  const data = JSON.parse(readBytes(file)?.toString("utf8") ?? "null");
  if (!data || typeof data.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name) ||
      !installPath(data.route) || !statePath(data.staging) || !statePath(data.backup) ||
      (data.identity !== undefined && !validIdentity(data.identity)) ||
      (data.publication !== undefined && (!validIdentity(data.publication?.identity) ||
        typeof data.publication.source !== "string" || typeof data.publication.sha256 !== "string"))) {
    throw new Error(`Invalid skill transaction record ${file}.`);
  }
  return data;
}

function transactionRecords(root: string, scope: SkillScope) {
  const directory = transactionDirectory(root, scope);
  if (!stat(directory)) return [];
  return readdirSync(directory).filter((name) => name.endsWith(".json")).map((name) => join(directory, name));
}

function stageRoute(route: SkillRoute, stage: string): SkillRoute {
  return { requested: join(dirname(route.requested), basename(stage)), destination: stage };
}

function planRecovery(root: string, scope: SkillScope, destinations: DestinationPlan) {
  const user = scope === "user";
  const recoveries: Recovery[] = [];
  for (const record of transactionRecords(root, scope)) {
    const id = basename(record, ".json");
    if (!transactionId.test(id)) throw new Error(`Invalid skill transaction name ${record}. Inspect it before running Atlas.`);
    const transaction = readTransaction(record);
    const route = decodeRoute(root, scope, transaction.name, transaction.route);
    const { staging, backup } = transactionPaths(root, scope, route, id);
    if (join(root, transaction.staging) !== staging || join(root, transaction.backup) !== backup) {
      throw new Error(`Unexpected paths in skill transaction ${record}. Inspect it before running Atlas.`);
    }
    checkSkillRoute(root, scope, route);
    const stage = stageRoute(route, staging);
    destinations.add(stage.requested, stage.destination);
    skillDestination(root, scope, stage, ["staged/SKILL.md", "previous/SKILL.md"]);
    const entry = stat(staging);
    if (entry && !matchesIdentity(staging, transaction.identity)) {
      throw new Error(`Skill staging directory ${staging} needs manual review. It does not match ${record}.`);
    }
    let restore: string | undefined;
    if (entry && stat(backup)) {
      const installed = ownershipAt(backup, user);
      if (!installed?.source || !verifiedCopy(backup, installed.sha256, user)) {
        throw new Error(`Cannot verify interrupted skill backup ${backup}. Inspect it before running Atlas.`);
      }
      if (stat(route.destination)) {
        const published = ownershipAt(route.destination, user);
        if (published?.source !== installed.source || !verifiedCopy(route.destination, published.sha256, user)) {
          throw new Error(`Cannot reconcile interrupted skill backup ${backup}. Inspect it alongside ${route.destination}.`);
        }
      } else {
        if (recoveries.some((entry) => entry.backup && entry.route.destination === route.destination)) {
          throw new Error(`Multiple interrupted backups exist for ${route.destination}. Restore the intended copy before running Atlas.`);
        }
        restore = backup;
      }
    }
    const publication = transaction.publication;
    const published = publication !== undefined && matchesIdentity(route.destination, publication.identity);
    if (published) {
      const marker = ownershipAt(route.destination, user);
      if (marker?.source !== publication.source || marker.sha256 !== publication.sha256 ||
          !verifiedCopy(route.destination, publication.sha256, user)) {
        throw new Error(`Recorded publication at ${route.destination} has local edits. Inspect ${record} before running Atlas.`);
      }
    }
    recoveries.push({ record, transaction, route, staging, backup: restore, published });
  }
  return recoveries;
}

function recoveryMessage({ staging, route, backup, published }: Recovery, dryRun: boolean) {
  if (published) return `${dryRun ? "Would recover" : "Recovered"} recorded skill publication at ${route.destination}.`;
  return backup ? `${dryRun ? "Would restore" : "Restored"} interrupted skill backup to ${route.destination}.`
    : `${dryRun ? "Would clean" : "Cleaned"} recorded skill staging at ${staging}.`;
}

function cleanTransaction(root: string, scope: SkillScope, entry: Recovery) {
  // Stage cleanup may use the recorded physical route after a host alias changes.
  // No write may then follow the new alias or an alias inserted into the old path.
  writePath(root, entry.staging, false);
  const stage = stat(entry.staging);
  if (stage && !matchesIdentity(entry.staging, entry.transaction.identity)) {
    throw new Error(`Skill staging directory ${entry.staging} changed. It needs manual review.`);
  }
  if (entry.backup) {
    checkSkillRoute(root, scope, entry.route);
    if (stat(entry.route.destination)) throw new Error(`${entry.route.destination} appeared during skill recovery. Rerun the command.`);
    const user = scope === "user";
    const installed = ownershipAt(entry.backup, user);
    if (!installed?.source || !verifiedCopy(entry.backup, installed.sha256, user)) {
      throw new Error(`Interrupted skill backup ${entry.backup} changed. It needs manual review.`);
    }
    renameSync(entry.backup, entry.route.destination);
  }
  if (stage) rmSync(entry.staging, { recursive: true });
  if (!entry.published) rmSync(writePath(root, entry.record, false));
}

function recoverSkills(root: string, scope: SkillScope, recoveries: Recovery[]) {
  return recoveries.map((entry) => {
    checkSkillRoute(root, scope, entry.route);
    cleanTransaction(root, scope, entry);
    return recoveryMessage(entry, false);
  });
}

type InstallItem = SkillRoute & { action: "install" | "adopt" | "current" | "update"; id?: string };
type ObsoleteCopy = SkillRoute & { removable: boolean };
type InstallPlan = { items: InstallItem[]; obsolete: ObsoleteCopy[]; paths: InstallPath[]; summary: string };

function checkObsolete(target: string, pin: SkillPin, user: boolean) {
  try {
    const installed = ownershipAt(target, user);
    return installed?.source === pin.source && installed.revision === pin.revision &&
      installed.sha256 === pin.sha256 && verifiedCopy(target, pin.sha256, user);
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

function planInstall(options: {
  root: string; scope: SkillScope; selected: SkillHost[]; name: string; skill: Skill; sha256: string;
  previous: SkillPin | undefined; recoveries: Recovery[]; destinations: DestinationPlan;
}): InstallPlan {
  const { root, scope, selected, name, skill, sha256, previous, recoveries, destinations } = options;
  const user = scope === "user";
  const legacy = previous !== undefined && previous.paths === undefined;
  const recorded = previous?.paths?.map((path) => decodeRoute(root, scope, name, path)) ?? [];
  const items: InstallItem[] = [];
  const paths: InstallPath[] = [];
  const resources = [...skill.files.map((file) => file.path), marker];
  for (const dir of coverSkillDirs(selected, scope)) {
    const route = skillRoute(root, scope, join(root, dir, name));
    destinations.add(route.requested, route.destination);
    skillDestination(root, scope, route, resources);
    const recovery = recoveries.find((entry) => entry.route.destination === route.destination);
    const { action } = planTarget(dirname(route.destination), name, skill, sha256, user, recovery?.backup);
    const owned = recorded.some(({ destination }) => destination === route.destination) ||
      (recovery?.published && recovery.transaction.publication?.source === skill.source);
    if (action === "update" && !owned && !legacy) {
      throw new Error(`Atlas did not record publishing ${route.destination}. Move the existing skill aside before installing this version.`);
    }
    if (action === "install" || action === "update") {
      const id = randomUUID();
      const { staging } = transactionPaths(root, scope, route, id);
      const stage = stageRoute(route, staging);
      destinations.add(stage.requested, stage.destination);
      skillDestination(root, scope, stage, resources.map((file) => join("staged", file)));
      items.push({ ...route, action, id });
    } else {
      items.push({ ...route, action });
    }
    if (action === "install" || owned || legacy) paths.push(recordRoute(root, route));
  }

  const obsolete: ObsoleteCopy[] = [];
  for (const route of recorded) {
    if (items.some(({ destination }) => destination === route.destination)) continue;
    checkSkillRoute(root, scope, route);
    destinations.add(route.requested, route.destination);
    const backup = recoveries.find((entry) => entry.route.destination === route.destination)?.backup;
    const existing = backup ?? route.destination;
    if (!stat(existing)) continue;
    obsolete.push({ ...route, removable: checkObsolete(existing, previous!, user) });
  }

  const summary = items.map(({ requested, destination, action }) =>
    `${action}: ${requested === destination ? destination : `${requested} -> ${destination}`}`).join("\n");
  return { items, summary, obsolete, paths };
}

type BeforeSkillPublish = (staged: string, target: string) => void;
type PublicationHooks = {
  exchange?: typeof exchangeDirectories;
  rename?: (from: string, to: string) => void;
};

function applyInstall(options: {
  root: string; scope: SkillScope; plan: InstallPlan; name: string; skill: Skill; sha256: string;
  beforePublish?: BeforeSkillPublish; hooks?: PublicationHooks;
}) {
  const { root, scope, plan, name, skill, sha256, beforePublish, hooks } = options;
  const user = scope === "user";
  const exchange = hooks?.exchange ?? exchangeDirectories;
  const rename = hooks?.rename ?? renameSync;
  const ownership = JSON.stringify({ source: skill.source, revision: skill.revision, sha256 }) + "\n";
  const completed: string[] = [];
  for (const item of plan.items) {
    const base = dirname(item.destination);
    const check = () => {
      checkSkillRoute(root, scope, item);
      if (planTarget(base, name, skill, sha256, user).action !== item.action) {
        throw new Error(`Skill destination "${item.requested}" changed during installation. Rerun the command.`);
      }
    };
    check();
    if (item.action === "current") continue;
    if (item.action === "adopt") {
      if (!createFile(join(item.destination, marker), ownership)) {
        throw new Error(`Skill ownership at ${item.requested} changed during adoption. Rerun the command.`);
      }
      continue;
    }
    const { record, staging, backup } = transactionPaths(root, scope, item, item.id!);
    const staged = join(staging, "staged");
    const transaction: SkillTransaction = {
      name, route: recordRoute(root, item), staging: relativePath(root, staging), backup: relativePath(root, backup),
    };
    if (stat(staging) || !createFile(record, JSON.stringify(transaction) + "\n")) {
      throw new Error(`Skill transaction path already exists at ${staging} or ${record}. Rerun the command.`);
    }
    let moved = false;
    let published = false;
    try {
      mkdirSync(base, { recursive: true });
      mkdirSync(staging);
      transaction.identity = fileIdentity(staging)!;
      replaceFile(record, JSON.stringify(transaction) + "\n");
      mkdirSync(staged);
      for (const file of skill.files) {
        const target = join(staged, file.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.bytes, { mode: file.executable ? 0o755 : 0o644 });
        if (process.platform !== "win32" && file.executable) chmodSync(target, 0o755);
      }
      writeFileSync(join(staged, marker), ownership);
      transaction.publication = { identity: fileIdentity(staged)!, source: skill.source, sha256 };
      replaceFile(record, JSON.stringify(transaction) + "\n");
      beforePublish?.(staged, item.destination);
      check();
      if (!matchesIdentity(staging, transaction.identity) ||
          !matchesIdentity(staged, transaction.publication.identity) || stat(backup)) {
        throw new Error(`Skill staging at ${staging} changed during publication. Inspect its transaction before retrying.`);
      }
      checkSkillRoute(root, scope, item);
      if (item.action === "update") {
        if (exchange(staged, item.destination)) {
          published = true;
          completed.push(record);
          continue;
        }
        rename(item.destination, backup);
        moved = true;
      }
      rename(staged, item.destination);
      moved = false;
      published = true;
      completed.push(record);
    } finally {
      if (moved) {
        if (stat(item.destination)) {
          throw new Error(`Skill destination ${item.destination} appeared during publication. Inspect the recorded backup at ${backup}.`);
        }
        rename(backup, item.destination);
      }
      if (transaction.identity) cleanTransaction(root, scope, { record, transaction, route: item, staging, published });
      else rmSync(record);
    }
  }
  return completed;
}

function obsoleteMessage(copy: ObsoleteCopy, dryRun: boolean) {
  if (!copy.removable) return `Left obsolete skill copy at ${copy.destination} because it has local edits or its ownership could not be verified.`;
  return dryRun ? `Would remove obsolete skill copy ${copy.destination}` : `Removed obsolete skill copy at ${copy.destination}.`;
}

function removeObsolete(root: string, scope: SkillScope, plan: InstallPlan, previous: SkillPin | undefined) {
  for (const item of plan.items) checkSkillRoute(root, scope, item);
  return plan.obsolete.flatMap((copy) => {
    checkSkillRoute(root, scope, copy);
    if (!stat(copy.destination)) return [];
    const removable = copy.removable && checkObsolete(copy.destination, previous!, scope === "user");
    if (removable) {
      checkSkillRoute(root, scope, copy);
      rmSync(copy.destination, { recursive: true });
    }
    return [obsoleteMessage({ ...copy, removable }, false)];
  });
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

export async function installSkill(root: string, request: string, options: Options, beforePublish?: BeforeSkillPublish, hooks?: PublicationHooks) {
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
    const destinations = new DestinationPlan(scope);
    const recoveries = planRecovery(scope, options.scope, destinations);
    const install = planInstall({
      root: scope, scope: options.scope, selected, name, skill, sha256, previous: oldPin, recoveries, destinations,
    });
    reserveRecoveryTargets(recoveries, [install], destinations);
    return { state, selected, recoveries, install, oldPin };
  }

  if (options.dryRun) {
    const { recoveries, install } = plan();
    return [...recoveries.map((entry) => recoveryMessage(entry, true)), install.summary,
      ...install.obsolete.map((copy) => obsoleteMessage(copy, true))].join("\n");
  }
  // Validate host and state destinations before the write lock creates state.
  plan();
  return ledger.withWrite(() => {
    const { state, selected, recoveries, install, oldPin } = plan();
    const { pin, text } = ledger.encode(skill, sha256, next);
    const recovered = recoverSkills(scope, options.scope, recoveries);
    ledger.cache(pin, text);
    const completed = applyInstall({ root: scope, scope: options.scope, plan: install, name, skill, sha256, beforePublish, hooks });
    const obsolete = removeObsolete(scope, options.scope, install, oldPin);
    ledger.write({
      selections: { ...state.selections, [name]: { ...next, hosts: selected } },
      pins: { ...state.pins, [name]: { ...pin, paths: install.paths } },
    });
    finishTransactions(scope, completed, recoveries, [install]);
    return [...recovered, install.summary, ...obsolete].join("\n");
  });
}

function reserveRecoveryTargets(recoveries: Recovery[], installs: InstallPlan[], destinations: DestinationPlan) {
  const planned = new Set(installs.flatMap(({ items, obsolete }) => [...items, ...obsolete].map(({ destination }) => destination)));
  for (const { backup, route } of recoveries) {
    if (backup && !planned.has(route.destination)) destinations.add(route.requested, route.destination);
  }
}

function finishTransactions(root: string, completed: string[], recoveries: Recovery[], plans: InstallPlan[]) {
  const recorded = new Set(plans.flatMap(({ paths }) => paths.map(({ destination }) => join(root, destination))));
  for (const entry of recoveries) {
    if (entry.published && recorded.has(entry.route.destination)) completed.push(entry.record);
  }
  for (const record of completed) rmSync(writePath(root, record, false));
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

  function validate(destinations = new DestinationPlan(scope)) {
    if (JSON.stringify(ledger.read()) !== JSON.stringify(state)) {
      throw new Error("Skill selections changed during sync. Rerun the command.");
    }
    const recoveries = planRecovery(scope, scopeType, destinations);
    const copies = installs.map((item) => ({
      ...item, plan: planInstall({
        root: scope, scope: scopeType, selected: item.hosts, name: item.name, skill: item.skill,
        sha256: item.sha256, previous: item.pin, recoveries, destinations,
      }),
    }));
    reserveRecoveryTargets(recoveries, copies.map(({ plan }) => plan), destinations);
    return { recoveries, copies };
  }

  return {
    preview(prepared: ReturnType<typeof validate>) {
      return [...prepared.recoveries.map((entry) => recoveryMessage(entry, true)),
        ...prepared.copies.flatMap(({ plan }) => [plan.summary, ...plan.obsolete.map((copy) => obsoleteMessage(copy, true))])].join("\n");
    },
    withWrite<T>(action: () => Promise<T>) {
      return ledger.withWrite(action);
    },
    validate,
    apply(prepared: ReturnType<typeof validate>) {
      const recovered = recoverSkills(scope, scopeType, prepared.recoveries);
      const completed = prepared.copies.flatMap(({ plan, name, skill, sha256, pin, text }) => {
        ledger.cache(pin, text);
        return applyInstall({ root: scope, scope: scopeType, plan, name, skill, sha256 });
      });
      const obsolete = prepared.copies.flatMap(({ plan, pin }) => removeObsolete(scope, scopeType, plan, pin));
      const pins = { ...state.pins };
      for (const { name, pin, plan } of prepared.copies) pins[name] = { ...pin, paths: plan.paths };
      if (JSON.stringify(pins) !== JSON.stringify(state.pins)) ledger.writePins(pins);
      finishTransactions(scope, completed, prepared.recoveries, prepared.copies.map(({ plan }) => plan));
      return [...recovered, ...prepared.copies.map(({ plan }) => plan.summary), ...obsolete].join("\n");
    },
  };
}

export function skillDiagnostics(root: string, scope: SkillScope, selected: SkillHost[], home?: string): Diagnostic[] {
  root = realpathSync(root);
  const ledger = new SkillState(root, scope);
  const diagnostics: Diagnostic[] = [];
  const label = (file: string) => inside(root, file) ? (scope === "user" ? "~/" : "") + relative(root, file) : file;
  if (stat(ledger.writeLock)) {
    diagnostics.push({ ok: false, level: "fail", file: label(ledger.writeLock),
      message: "Atlas has a skill write lock. Confirm no Atlas process is writing before removing the lock." });
  }
  for (const record of transactionRecords(root, scope)) {
    diagnostics.push({ ok: true, level: "warn", file: label(record),
      message: "Recorded skill transaction needs manual review if sync cannot recover it." });
  }
  const bases = [...requestedBases(root, scope),
    ...(scope === "user" ? [...legacyCodexSkillDirs(root, home), join(copilotHome(root, home), "skills")] : [])];
  const stagingLocations = [
    ...bases.map((base) => ({ base, prefix: stagingPrefix })),
    ...[...new Set(bases.map(dirname))].flatMap((base) => [
      { base, prefix: legacyStagingPrefix }, { base, prefix: stagingPrefix },
    ]),
  ];
  const scanned = new Set<string>();
  for (const { base: requested, prefix } of stagingLocations) {
    let base;
    try {
      base = writePath(root, requested, scope === "user");
      if (!stat(base)?.isDirectory()) continue;
    } catch (error) {
      if (!(error instanceof UnsafeDestination) && (error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error;
      continue;
    }
    const key = JSON.stringify([base, prefix]);
    if (scanned.has(key)) continue;
    scanned.add(key);
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
      diagnostics.push({ ok: true, level: "warn", file: label(join(requested, entry.name)),
        message: "Skill staging directory needs manual review." });
    }
  }

  const state = ledger.read();
  for (const name of Object.keys(state.selections)) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined;
    for (const path of pin?.paths ?? []) {
      const route = decodeRoute(root, scope, name, path);
      const file = join(route.destination, "SKILL.md");
      try {
        checkSkillRoute(root, scope, route);
        if (stat(file)?.isFile()) continue;
        diagnostics.push({ ok: false, level: "fail", file: label(file), message: `Skill "${name}" is missing from its recorded install path. Run atlas sync.` });
      } catch (error) {
        diagnostics.push({ ok: false, level: "fail", file: label(file), message: errorMessage(error) });
      }
    }
  }
  return [...diagnostics, ...duplicateSkillDiagnostics(root, scope, selected, state, home)];
}

function duplicateSkillDiagnostics(root: string, scope: SkillScope, selected: SkillHost[], state: ReturnType<SkillState["read"]>, home?: string): Diagnostic[] {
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
          found.push({ name: declaredSkillName(bytes), file: join(physical, entry.name, "SKILL.md") });
        } catch (error) {
          diagnostics.push({ ok: true, level: "warn", file: label(file), message: `Malformed skill metadata. ${errorMessage(error)}` });
        }
      }
    }
    scanned.set(physical, found);
    return found;
  }

  const selections = Object.values(state.selections);
  const active = scope === "project" && selections.length > 0
    ? new Set(selections.flatMap(({ hosts }) => hosts)) : new Set(selected);
  for (const host of hosts as readonly RegisteredHost[]) {
    if (!active.has(host.id) || host.id === "amp" || host.id === "opencode") continue;
    const paths = [
      ...[...skillDirs(host, scope), ...(host.additionalSkillDirs?.[scope] ?? [])].map((dir) => join(root, dir)),
      ...(host.id === "codex" && scope === "user" ? legacyCodexSkillDirs(root, home) : []),
      ...(host.id === "copilot" && scope === "user" ? [join(copilotHome(root, home), "skills")] : []),
    ];
    const byName = new Map<string, Set<string>>();
    for (const path of new Set(paths)) {
      for (const { name, file } of names(path)) {
        const declared = Object.hasOwn(state.selections, name) ? state.selections[name] : undefined;
        if (scope === "project" && declared && !declared.hosts.includes(host.id)) continue;
        const files = byName.get(name) ?? new Set<string>();
        files.add(file);
        byName.set(name, files);
      }
    }
    for (const [name, files] of byName) {
      if (files.size < 2) continue;
      const copies = duplicates.get(name) ?? { hosts: [], files: new Set<string>() };
      copies.hosts.push(host.name);
      for (const file of files) copies.files.add(file);
      duplicates.set(name, copies);
    }
  }
  for (const [name, copies] of duplicates) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined;
    const recorded = new Set(pin?.paths?.map((path) => join(root, path.destination)));
    const deliberate = pin !== undefined && [...copies.files].every((file) =>
      recorded.has(dirname(file)) && checkObsolete(dirname(file), pin, scope === "user"));
    const files = [...copies.files].map(label).sort();
    const message = `${copies.hosts.join(", ")} can read duplicate copies of skill "${name}" from ${files.join(", ")}.`;
    diagnostics.push({ ok: true, level: deliberate ? "info" : "warn", file: files[0]!, message });
  }
  return diagnostics;
}
