import { lstatSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { guidanceDigest, readCachedPack, writeCachedPack } from "./lock.ts";
import { isResourcePath } from "./descriptor.ts";
import { replaceFile, writePath } from "./files.ts";
import { isHostId, type Scope } from "./host-targets.ts";
import type { HostId } from "./hosts.ts";

export type SkillHost = HostId;
export type SkillScope = Scope;
export type SkillFile = { path: string; bytes: Uint8Array; executable: boolean };
export type Skill = { files: SkillFile[]; source: string; revision?: string };
export type SkillSelection = { request: string; hosts: SkillHost[]; ref?: string; path?: string; name?: string; from?: string };
export type InstallPath = { requested: string; destination: string };
export type SkillPin = { source: string; revision?: string; sha256: string; cache: string; selection: string; paths?: InstallPath[] };
type State = { selections: Record<string, SkillSelection>; pins: Record<string, SkillPin> };
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sha = /^[a-f0-9]{64}$/;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readMap<T>(path: string, key: string, validate: (value: unknown) => value is T): Record<string, T> {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return {};
  if (!info.isFile()) throw new Error(`${path} must be a regular file.`);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  if (!record(data) || data.schema !== 1 || Object.keys(data).length !== 2 || !record(data[key])) {
    throw new Error(`${path} must contain schema 1 and a ${key} object.`);
  }
  const pairs: [string, T][] = [];
  for (const [name, item] of Object.entries(data[key])) {
    if (!skillName.test(name) || name.length > 64 || !validate(item)) throw new Error(`Invalid skill entry "${name}" in ${path}.`);
    pairs.push([name, item]);
  }
  return Object.fromEntries(pairs);
}

function optionalText(value: unknown) {
  return value === undefined || (typeof value === "string" && value.length > 0);
}

function selection(value: unknown): value is SkillSelection {
  return record(value) && Object.keys(value).every((key) => ["request", "hosts", "ref", "path", "name", "from"].includes(key)) &&
    typeof value.request === "string" && Boolean(value.request) &&
    Array.isArray(value.hosts) && value.hosts.length > 0 && value.hosts.every(isHostId) &&
    optionalText(value.ref) && optionalText(value.path) && optionalText(value.name) && optionalText(value.from);
}

export function statePath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/[\\\0:]/.test(value) &&
    !isAbsolute(value) && value.split("/").every((part) => part !== "" && part !== "." && part !== "..") &&
    posix.normalize(value) === value;
}

export function installPath(value: unknown): value is InstallPath {
  return record(value) && Object.keys(value).length === 2 && statePath(value.requested) && statePath(value.destination);
}

function pin(value: unknown): value is SkillPin {
  return record(value) && Object.keys(value).every((key) => ["source", "revision", "sha256", "cache", "selection", "paths"].includes(key)) &&
    typeof value.source === "string" && Boolean(value.source) && optionalText(value.revision) &&
    typeof value.sha256 === "string" && sha.test(value.sha256) && typeof value.cache === "string" && sha.test(value.cache) &&
    typeof value.selection === "string" && sha.test(value.selection) &&
    (value.paths === undefined || (Array.isArray(value.paths) && value.paths.every(installPath)));
}

export function selectionDigest({ request, ref, path, name, from }: SkillSelection) {
  return guidanceDigest(JSON.stringify([request, ref, path, name, from]));
}

function writeJson(path: string, key: string, items: Record<string, unknown>) {
  const sorted = Object.fromEntries(Object.keys(items).sort().map((name) => [name, items[name]]));
  replaceFile(path, JSON.stringify({ schema: 1, [key]: sorted }, null, 2) + "\n");
}

export class SkillState {
  #root: string;
  #scope: SkillScope;
  #directory: string;
  #manifest: string;
  #lock: string;
  #cache: string;
  constructor(root: string, scope: SkillScope) {
    this.#root = root;
    this.#scope = scope;
    this.#directory = writePath(root, join(root, ".atlas"), scope === "user");
    const hidden = lstatSync(this.#directory, { throwIfNoEntry: false });
    if (hidden && !hidden.isDirectory()) throw new Error(".atlas must be a real directory.");
    const config = scope === "user" ? this.#directory : root;
    this.#manifest = join(config, "atlas.skills.json");
    this.#lock = join(config, "atlas.skills.lock.json");
    this.#cache = join(this.#directory, "skill-cache");
  }

  read(): State {
    const manifest = writePath(this.#root, this.#manifest, this.#scope === "user");
    const lock = writePath(this.#root, this.#lock, this.#scope === "user");
    if (manifest === lock) throw new Error(`The skill manifest and lock resolve to the same file at ${manifest}.`);
    return { selections: readMap(manifest, "skills", selection), pins: readMap(lock, "skills", pin) };
  }

  get writeLock() {
    return join(this.#directory, ".skill-write-lock");
  }

  async withWrite<T>(action: () => T | Promise<T>): Promise<T> {
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    const lock = this.writeLock;
    try {
      mkdirSync(lock);
    } catch (error) {
      if (lstatSync(lock, { throwIfNoEntry: false })) {
        throw new Error("Atlas has a skill write lock. If the install was interrupted, confirm no Atlas process is writing before removing .atlas/.skill-write-lock.");
      }
      throw error;
    }
    try {
      return await action();
    } finally {
      rmdirSync(lock);
    }
  }

  writePins(pins: State["pins"]) {
    const lock = writePath(this.#root, this.#lock, this.#scope === "user");
    writeJson(lock, "skills", pins);
  }

  write(state: State) {
    const manifest = writePath(this.#root, this.#manifest, this.#scope === "user");
    this.writePins(state.pins);
    writeJson(manifest, "skills", state.selections);
  }

  encode(skill: Skill, sha256: string, selection: SkillSelection) {
    const text = JSON.stringify([...skill.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
      .map(({ path, bytes, executable }) => [path, Buffer.from(bytes).toString("base64"), executable]));
    const pin: SkillPin = {
      source: skill.source, ...(skill.revision === undefined ? {} : { revision: skill.revision }),
      sha256, cache: guidanceDigest(text), selection: selectionDigest(selection),
    };
    return { pin, text };
  }

  cache(pin: SkillPin, text: string) {
    const info = lstatSync(this.#cache, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error(".atlas/skill-cache must be a real directory.");
    if (!info) mkdirSync(this.#cache, { mode: 0o700 });
    const ignore = join(this.#cache, ".gitignore");
    if (!lstatSync(ignore, { throwIfNoEntry: false })) writeFileSync(ignore, "*\n", { flag: "wx" });
    writeCachedPack(this.#cache, { version: "1.0.0", source: pin.source, sha256: pin.cache }, text);
  }

  cached(pin: SkillPin): Skill | undefined {
    const data = readCachedPack(this.#cache, { version: "1.0.0", source: pin.source, sha256: pin.cache });
    if (data === undefined) return undefined;
    const value: unknown = JSON.parse(data);
    if (!Array.isArray(value) || value.length > 256) throw new Error("Invalid cached skill bundle.");
    const files: SkillFile[] = value.map((item: unknown) => {
      if (!Array.isArray(item) || item.length !== 3 || typeof item[0] !== "string" ||
          !isResourcePath(item[0]) || item[0] === ".atlas-skill.json" || item[0].split("/").includes(".git") ||
          typeof item[1] !== "string" || typeof item[2] !== "boolean") throw new Error("Invalid cached skill resource.");
      return { path: item[0], bytes: Buffer.from(item[1], "base64"), executable: item[2] };
    });
    return { source: pin.source, revision: pin.revision, files };
  }
}
