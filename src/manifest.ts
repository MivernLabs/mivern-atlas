import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { resolvePack, type Pack } from "./catalog.ts";
import { materializeDescriptor, parseDescriptor } from "./descriptor.ts";
import { listGithubDirectory, readGithubText, type GithubSource } from "./github.ts";
import { guidanceDigest, readCachedPack, type LockedPack } from "./lock.ts";
import { isHostId } from "./host-targets.ts";
import { validateScopePath } from "./scope-path.ts";
import type { HostId } from "./hosts.ts";
import { anchorReadings, anchorRoute, type PathValue } from "./paths.ts";

export type SourceSpec = string | GithubSource;
type SourcePaths = Record<string, SourceSpec>;
export type Pin = string | { version: string; sha256: string };
export type PackGroup<T> = { packs: Record<string, T> };
export type PackGroups<T> = PackGroup<T> & { scopes?: Record<string, PackGroup<T>> };
export type Manifest = PackGroups<Pin> & { schema: 1; sources?: SourcePaths; hosts?: HostId[] };
const segment = "[a-z][a-z0-9-]*";
const identifier = new RegExp(`^${segment}$`);
const qualified = new RegExp(`^(${segment})/(${segment})$`);
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const commitPattern = /^[a-f0-9]{40}$/;
const githubRepo = /^(?:https:\/\/github\.com\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function isSourceAlias(name: string) {
  return identifier.test(name);
}

export function packRequest(request: string) {
  const at = request.lastIndexOf("@");
  const name = at < 0 ? request : request.slice(0, at);
  const version = at < 0 ? undefined : request.slice(at + 1);
  if ((!identifier.test(name) && !qualified.test(name)) || (version !== undefined && !versionPattern.test(version))) {
    throw new Error(`Invalid pack request "${request}". Use name, source/name, or append @MAJOR.MINOR.PATCH.`);
  }
  return { name, version };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sourceStat(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if (record(error) && (error.code === "ENOTDIR" || error.code === "ELOOP")) return undefined;
    throw error;
  }
}

export function parseManifest(raw: string, label: string, profile: "project" | "user" = "project"): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
  if (!record(value) || value.schema !== 1 || !record(value.packs)) {
    throw new Error(`${label} must have schema 1 and a packs object.`);
  }
  const unsupported = Object.keys(value).find((key) => !["schema", "packs", "sources", "hosts", "scopes"].includes(key));
  if (unsupported !== undefined) {
    throw new Error(`Unsupported manifest field "${unsupported}". Check ${label} or use a compatible Atlas build.`);
  }

  const hosts = value.hosts;
  if (hosts !== undefined && (!Array.isArray(hosts) || !hosts.every(isHostId))) {
    throw new Error(`Expected hosts to be an array of Atlas host IDs in ${label}. Run atlas hosts for the supported IDs.`);
  }
  let sources: SourcePaths | undefined;
  if (Object.hasOwn(value, "sources")) {
    if (!record(value.sources)) throw new Error(`Expected a sources object in ${label}.`);
    sources = Object.fromEntries(Object.entries(value.sources).map(([name, spec]): [string, SourceSpec] => {
      if (!isSourceAlias(name)) throw new Error(`Invalid source alias "${name}" in ${label}.`);
      if (typeof spec === "string" && (isLocalSourcePath(spec) || (profile === "user" && isAbsolute(spec) && !/[\x00-\x1f]/.test(spec)))) return [name, spec];
      if (record(spec) && Object.keys(spec).every(key => ["repo", "ref", "path"].includes(key)) &&
          typeof spec.repo === "string" && githubRepo.test(spec.repo) &&
          typeof spec.ref === "string" && commitPattern.test(spec.ref) &&
          (spec.path === undefined || (typeof spec.path === "string" && isGithubSubdir(spec.path)))) {
        return [name, { repo: spec.repo, ref: spec.ref, ...(spec.path === undefined ? {} : { path: spec.path }) }];
      }
      throw new Error(`Invalid source "${name}" in ${label}. Use a relative directory or a GitHub repository with an exact commit SHA.`);
    }));
  }
  const packs = parsePins(value.packs, label);
  let scopes: Manifest["scopes"];
  if (Object.hasOwn(value, "scopes")) {
    if (profile === "user") throw new Error(`Per-path scopes are only supported in project manifests. Remove scopes from ${label}.`);
    if (!record(value.scopes)) throw new Error(`Expected a scopes object in ${label}.`);
    const canonical = new Map<string, string>();
    scopes = Object.fromEntries(Object.entries(value.scopes).map(([path, scope]) => {
      validateScopePath(path);
      const key = path.toLowerCase();
      const previous = canonical.get(key);
      if (previous !== undefined) throw new Error(`Scope "${path}" differs only in case from "${previous}". Use one spelling.`);
      canonical.set(key, path);
      const where = `${label} scopes[${JSON.stringify(path)}]`;
      if (!record(scope) || Object.keys(scope).length !== 1 || !record(scope.packs)) {
        throw new Error(`Expected ${where} to contain only a packs object.`);
      }
      return [path, { packs: parsePins(scope.packs, where) }];
    }));
  }
  return { schema: 1, ...(sources === undefined ? {} : { sources }), ...(hosts === undefined ? {} : { hosts }),
    packs, ...(scopes === undefined ? {} : { scopes }) };
}

function parsePins(value: Record<string, unknown>, label: string) {
  const pins: [string, Pin][] = [];
  for (const [name, pin] of Object.entries(value)) {
    if (identifier.test(name) && typeof pin === "string" && versionPattern.test(pin)) {
      pins.push([name, pin]);
    } else if (qualified.test(name) && record(pin) && Object.keys(pin).length === 2 &&
        typeof pin.version === "string" && versionPattern.test(pin.version) &&
        typeof pin.sha256 === "string" && /^[a-f0-9]{64}$/.test(pin.sha256)) {
      pins.push([name, { version: pin.version, sha256: pin.sha256 }]);
    } else {
      throw new Error(`Invalid pack pin in ${label}: ${name}.`);
    }
  }
  return Object.fromEntries(pins);
}

export function isLocalSourcePath(path: string) {
  return Boolean(path.trim()) && !/[\x00-\x1f]/.test(path) &&
    !isAbsolute(path) && !win32.isAbsolute(path) && !/^[a-z]+:/i.test(path);
}

export function isGithubSubdir(path: string) {
  return path.split("/").every((part) => /^[a-z0-9_.-]+$/i.test(part) && part !== "." && part !== "..");
}

export function locateDirectPack(root: PathValue, path: string, cwd: string) {
  const file = resolve(cwd, path);
  if (!sourceStat(file)?.isFile()) throw new Error(`Pack descriptor "${path}" must be a regular file.`);
  const descriptor = parseDescriptor(readFileSync(file, "utf8"), path);
  const directory = dirname(file);
  if (basename(directory) !== descriptor.name || basename(file) !== `${descriptor.version}.json`) {
    throw new Error("Use a versioned descriptor at <catalog>/<pack>/<version>.json.");
  }
  // The working directory is physical and the root keeps its spelling, so relate both forms.
  return { path: anchorRoute(root, dirname(directory)), descriptor };
}

function chooseVersion(files: string[]) {
  return files.map((file) => file.replace(/\.(?:json|md)$/, ""))
    .filter((version) => versionPattern.test(version))
    .sort((a, b) => Bun.semver.order(b, a))[0];
}

function packDescriptor(raw: string, label: string, expectedName: string, expectedVersion: string) {
  const descriptor = parseDescriptor(raw, label);
  if (descriptor.name !== expectedName || descriptor.version !== expectedVersion) {
    throw new Error(`Descriptor ${label} does not identify ${expectedName}@${expectedVersion}.`);
  }
  return descriptor;
}

function readResource(directory: string, path: string) {
  const file = realpathSync(join(directory, path));
  const route = relative(directory, file);
  if (route === ".." || route.startsWith(`..${sep}`) || isAbsolute(route) || !sourceStat(file)?.isFile()) {
    throw new Error(`Pack resource "${path}" must be a regular file inside its pack directory.`);
  }
  return readFileSync(file, "utf8");
}

// The directory is set for a local pack and names the folder Atlas read it from.
export type Selection = { pack: Pack; pin: Pin; lock: LockedPack; directory?: string };
type ResolveOptions = { version?: string; locked?: LockedPack; cache?: string; offline?: boolean };

export async function selectPack(
  root: string | PathValue, sources: SourcePaths | undefined, name: string, pin?: Pin, options: ResolveOptions = {},
): Promise<Selection> {
  const requested = typeof pin === "string" ? pin : pin?.version ?? options.version;
  if (identifier.test(name) && (pin === undefined || typeof pin === "string")) {
    const pack = resolvePack(name, requested);
    return { pack, pin: pack.version, lock: { version: pack.version, sha256: guidanceDigest(pack.markdown), source: "atlas" } };
  }

  const [, alias, packName] = qualified.exec(name) ?? [];
  if (!alias || !packName || typeof pin === "string") {
    throw new Error(`Invalid pack name "${name}". Use a bundled name or source/name.`);
  }
  const source = sources && Object.hasOwn(sources, alias) ? sources[alias] : undefined;
  if (source === undefined) throw new Error(`Unknown pack source "${alias}". Configure it in atlas.json sources.`);

  let version: string | undefined = requested;
  let markdown: string;
  let location: string;
  let commit: string | undefined;
  let directory: string | undefined;
  if (typeof source === "string") {
    location = `path:${source}`;
    const chosen = chooseLocalPack(root, source, name, alias, packName, version, pin?.sha256);
    ({ version, markdown, directory } = chosen);
  } else {
    commit = source.ref;
    const repo = source.repo.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").toLowerCase();
    location = `github:${repo}:${source.path ?? ""}`;
    const locked = options.locked;
    const cached = locked && locked.version === version && locked.source === location &&
      locked.commit === commit && pin?.sha256 === locked.sha256 && options.cache
      ? readCachedPack(options.cache, locked)
      : undefined;
    if (cached !== undefined && version !== undefined) {
      markdown = cached;
    } else {
      if (options.offline) throw new Error(`No verified cached copy of "${name}". Run atlas sync online first.`);
      version ??= chooseVersion((await listGithubDirectory(source, commit, packName)).filter(file => file.endsWith(".json")));
      if (!version) throw new Error(`GitHub pack "${name}" has no versioned descriptors.`);
      const path = `${packName}/${version}.json`;
      const descriptor = packDescriptor(await readGithubText(source, commit, path), path, packName, version);
      const resources = new Map<string, string>();
      for (const entry of descriptor.resources) {
        if (entry.kind === "instructions") resources.set(entry.path, await readGithubText(source, commit, `${packName}/${entry.path}`));
      }
      markdown = materializeDescriptor(descriptor, (path) => {
        const text = resources.get(path);
        if (text === undefined) throw new Error(`Missing GitHub resource "${path}".`);
        return text;
      }).markdown;
    }
  }

  markdown = markdown.replaceAll("\r\n", "\n").trim();
  const sha256 = guidanceDigest(markdown);
  if (pin && pin.sha256 !== sha256) {
    throw new Error(`${commit ? "GitHub" : "Local"} pack ${name}@${version} changed. Restore its contents and publish changes under a new version file.`);
  }
  return {
    pack: { name, version, markdown },
    pin: { version, sha256 },
    lock: { version, source: location, sha256, ...(commit === undefined ? {} : { commit }) },
    ...(directory === undefined ? {} : { directory }),
  };
}

function readLocalPack(directory: string, name: string, packName: string, requested?: string) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((file) => (file.isFile() || file.isSymbolicLink()) && /\.(json|md)$/.test(file.name))
    .map((file) => file.name);
  const version = requested ?? chooseVersion(files);
  if (!version) throw new Error(`Local pack "${name}" has no versioned pack files.`);
  const descriptorPath = join(directory, `${version}.json`);
  if (files.includes(`${version}.json`)) {
    if (!sourceStat(descriptorPath)?.isFile()) throw new Error(`Pack descriptor ${name}/${version}.json must be a regular file.`);
    const descriptor = packDescriptor(readFileSync(descriptorPath, "utf8"), `${name}/${version}.json`, packName, version);
    const base = realpathSync(directory);
    return { version, markdown: materializeDescriptor(descriptor, (path) => readResource(base, path)).markdown };
  }
  const path = join(directory, `${version}.md`);
  if (!sourceStat(path)?.isFile()) {
    throw new Error(`Local pack ${name}@${version} must resolve to a regular Markdown file or descriptor. Check ${version}.md in the pack directory, including any link target.`);
  }
  return { version, markdown: readFileSync(path, "utf8") };
}

// A personal source route that leaves the home can have two readings (see
// anchorRoute). Use the one that holds the pack, and for a pin the one whose
// content matches it. Two readings that disagree are refused, never guessed.
function chooseLocalPack(root: string | PathValue, source: string, name: string, alias: string, packName: string, requested?: string, pinned?: string) {
  const readings = (typeof root === "string" ? [resolve(root, source)] : anchorReadings(root, source))
    .map((base) => join(base, packName)).filter((directory) => sourceStat(directory)?.isDirectory());
  if (readings.length === 0) {
    throw new Error(`Cannot find a directory for local pack "${name}". Check sources.${alias} ("${source}") in atlas.json and ensure it contains a "${packName}" directory.`);
  }
  if (readings.length === 1) return { directory: readings[0]!, ...readLocalPack(readings[0]!, name, packName, requested) };
  const candidates = readings.flatMap((directory) => {
    try {
      const pack = readLocalPack(directory, name, packName, requested);
      return [{ directory, ...pack, sha256: guidanceDigest(pack.markdown.replaceAll("\r\n", "\n").trim()) }];
    } catch {
      return [];
    }
  });
  const matches = pinned === undefined ? candidates : candidates.filter(({ sha256 }) => sha256 === pinned);
  const [first] = matches;
  if (first && matches.every(({ version, sha256 }) => version === first.version && sha256 === first.sha256)) return first;
  throw new Error(`Source "${alias}" ("${source}") can be read from ${readings.join(" or ")}, and ${pinned === undefined ? "they hold different packs" : "neither holds the pinned content"} for "${name}". Remove sources.${alias} from atlas.json and add it again with atlas source add so it names one folder.`);
}
