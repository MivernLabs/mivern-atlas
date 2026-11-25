import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, win32, isAbsolute } from "node:path";
import { resolvePack, type Pack } from "./catalog.ts";

type SourcePaths = Record<string, string>;
type Pin = string | { version: string; sha256: string };
export type Manifest = { schema: 1; sources?: SourcePaths; packs: Record<string, Pin> };
const segment = "[a-z][a-z0-9-]*";
const identifier = new RegExp(`^${segment}$`);
const qualified = new RegExp(`^(${segment})/(${segment})$`);
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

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

export function parseManifest(raw: string, label: string): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
  if (!record(value) || value.schema !== 1 || !record(value.packs)) {
    throw new Error(`${label} must have schema 1 and a packs object.`);
  }
  const unsupported = Object.keys(value).find((key) => !["schema", "packs", "sources"].includes(key));
  if (unsupported !== undefined) {
    throw new Error(`Unsupported manifest field "${unsupported}". Check ${label} or use a compatible Atlas build.`);
  }

  let sources: SourcePaths | undefined;
  if (Object.hasOwn(value, "sources")) {
    if (!record(value.sources)) throw new Error(`Expected a sources object in ${label}.`);
    sources = Object.fromEntries(Object.entries(value.sources).map(([name, path]) => {
      if (!identifier.test(name) || typeof path !== "string" || !path.trim() ||
          /[\x00-\x1f]/.test(path) || isAbsolute(path) || win32.isAbsolute(path) || /^[a-z]+:/i.test(path)) {
        throw new Error(`Invalid source "${name}" in ${label}. Use a relative directory path.`);
      }
      return [name, path];
    }));
  }
  const pins: [string, Pin][] = [];
  for (const [name, pin] of Object.entries(value.packs)) {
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
  return { schema: 1, ...(sources === undefined ? {} : { sources }), packs: Object.fromEntries(pins) };
}

export function selectPack(root: string, sources: SourcePaths | undefined, name: string, pin?: Pin): { pack: Pack; pin: Pin } {
  if (identifier.test(name) && (pin === undefined || typeof pin === "string")) {
    const pack = resolvePack(name, pin);
    return { pack, pin: pack.version };
  }
  const [, alias, packName] = qualified.exec(name) ?? [];
  if (!alias || !packName || typeof pin === "string") {
    throw new Error(`Invalid pack name "${name}". Use a bundled name or source/name.`);
  }
  const source = sources && Object.hasOwn(sources, alias) ? sources[alias] : undefined;
  if (source === undefined) throw new Error(`Unknown pack source "${alias}". Configure it in atlas.json sources.`);
  const directory = resolve(root, source, packName);
  if (!sourceStat(directory)?.isDirectory()) {
    throw new Error(`Cannot find a directory for local pack "${name}". Check sources.${alias} ("${source}") in atlas.json and ensure it contains a "${packName}" directory.`);
  }
  const version = pin?.version ?? readdirSync(directory, { withFileTypes: true })
    .filter((file) => (file.isFile() || file.isSymbolicLink()) && file.name.endsWith(".md"))
    .map((file) => file.name.slice(0, -3))
    .filter((candidate) => versionPattern.test(candidate))
    .sort((a, b) => Bun.semver.order(b, a))[0];
  if (version === undefined) throw new Error(`Local pack "${name}" has no versioned Markdown files.`);
  const path = join(directory, `${version}.md`);
  if (!sourceStat(path)?.isFile()) {
    throw new Error(`Local pack ${name}@${version} must resolve to a regular Markdown file. Check ${version}.md in the pack directory, including any link target.`);
  }
  const markdown = readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim();
  const sha256 = createHash("sha256").update(markdown).digest("hex");
  if (pin && pin.sha256 !== sha256) {
    throw new Error(`Local pack ${name}@${version} changed. Restore its contents and publish changes under a new version file.`);
  }
  return { pack: { name, version, markdown }, pin: { version, sha256 } };
}
