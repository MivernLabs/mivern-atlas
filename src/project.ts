import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolvePack } from "./catalog.ts";

type Manifest = { schema: 1; packs: Record<string, string> };
type ManifestLocation = { path: string; label: "atlas.json" | ".atlas/atlas.json" };
type Diagnostic = { ok: boolean; file: string; message: string };

const router = "# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n";
const header = /^<!-- atlas-generated: sha256=([a-f0-9]{64}) -->\n/;

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function readOptional(path: string) {
  const entry = stat(path);
  if (!entry) return undefined;
  if (!entry.isFile()) throw new Error(`Expected a regular file at ${path}.`);
  return readFileSync(path, "utf8");
}

function replaceFile(path: string, value: string) {
  const temporary = mkdtempSync(join(dirname(path), ".atlas-write-"));
  try {
    const file = join(temporary, "new");
    writeFileSync(file, value);
    renameSync(file, path);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function parseManifest(raw: string, label: string): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
  if (!value || typeof value !== "object" || !("schema" in value) || value.schema !== 1 ||
      !("packs" in value) || !value.packs || typeof value.packs !== "object" || Array.isArray(value.packs)) {
    throw new Error(`${label} must have schema 1 and a packs object.`);
  }
  const unsupported = Object.keys(value).find((key) => key !== "schema" && key !== "packs");
  if (unsupported !== undefined) {
    throw new Error(`Unsupported manifest field "${unsupported}". Check ${label} or use a compatible Atlas build.`);
  }
  const pins: [string, string][] = [];
  for (const [name, version] of Object.entries(value.packs)) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error(`Invalid pack pin in ${label}: ${name}.`);
    }
    pins.push([name, version]);
  }
  return { schema: 1, packs: Object.fromEntries(pins) };
}

function render(manifest: Manifest, label: string) {
  const packs = Object.entries(manifest.packs).sort(([left], [right]) => left.localeCompare(right, "en"));
  const sections = packs.map(([name, version]) => {
    const pack = resolvePack(name, version);
    return `<!-- ${name}@${version} -->\n\n${pack.markdown.replaceAll("\r\n", "\n").trim()}`;
  });
  const body = [
    "# Atlas guidance",
    `Generated from ${label}. Put project-specific instructions in the root AGENTS.md.`,
    ...sections,
  ].join("\n\n") + "\n";
  return `<!-- atlas-generated: sha256=${sha256(body)} -->\n${body}`;
}

export class Project {
  readonly #directory: string;
  readonly #manifest: string;
  readonly #legacyManifest: string;
  readonly #guidance: string;
  readonly #router: string;

  constructor(root: string) {
    this.#directory = join(root, ".atlas");
    this.#manifest = join(root, "atlas.json");
    this.#legacyManifest = join(this.#directory, "atlas.json");
    this.#guidance = join(this.#directory, "AGENTS.md");
    this.#router = join(root, "AGENTS.md");
  }

  #hasDirectory() {
    const entry = stat(this.#directory);
    if (entry && !entry.isDirectory()) throw new Error(".atlas must be a real directory.");
    return entry !== undefined;
  }

  #manifestLocation(): ManifestLocation {
    if (stat(this.#legacyManifest)) {
      if (stat(this.#manifest)) {
        throw new Error("Both atlas.json and .atlas/atlas.json exist. Reconcile the files and keep the selection in root atlas.json.");
      }
      return { path: this.#legacyManifest, label: ".atlas/atlas.json" };
    }
    return { path: this.#manifest, label: "atlas.json" };
  }

  #readManifest(location: ManifestLocation) {
    const raw = readOptional(location.path);
    if (raw === undefined) throw new Error("Missing atlas.json. Run atlas init in the project root.");
    return parseManifest(raw, location.label);
  }

  #withWriteLock<T>(action: () => T): T {
    if (!this.#hasDirectory()) {
      throw new Error("Missing .atlas directory. Run atlas init in the project root.");
    }
    const lock = join(this.#directory, ".write-lock");
    try {
      mkdirSync(lock);
    } catch (error) {
      if (stat(lock)) throw new Error("Another Atlas write is in progress. If interrupted, ensure no Atlas process is writing before removing .atlas/.write-lock.");
      throw error;
    }
    try {
      return action();
    } finally {
      rmdirSync(lock);
    }
  }

  #write(location: ManifestLocation, manifest: Manifest, writeManifest: boolean) {
    const guidance = render(manifest, location.label);
    const current = readOptional(this.#guidance)?.replaceAll("\r\n", "\n");
    if (current !== undefined && current !== guidance) {
      const marker = header.exec(current);
      if (!marker || sha256(current.slice(marker[0].length)) !== marker[1]) {
        throw new Error(".atlas/AGENTS.md has local edits or is unmanaged. Save its changes outside that file before regenerating.");
      }
    }
    const serialized = JSON.stringify(manifest, null, 2) + "\n";
    if (writeManifest && readOptional(location.path) !== serialized) replaceFile(location.path, serialized);
    if (current !== guidance) replaceFile(this.#guidance, guidance);
    return current !== guidance;
  }

  init() {
    if (!this.#hasDirectory()) mkdirSync(this.#directory, { recursive: true });
    return this.#withWriteLock(() => {
      const routerEntry = stat(this.#router);
      if (routerEntry && !routerEntry.isFile()) throw new Error("AGENTS.md must be a regular file.");
      const location = this.#manifestLocation();
      const hasManifest = stat(location.path) !== undefined;
      const manifest = hasManifest ? this.#readManifest(location) : { schema: 1, packs: { core: resolvePack("core").version } } as const;
      this.#write(location, manifest, !hasManifest);
      if (!routerEntry) writeFileSync(this.#router, router, { flag: "wx" });
      return routerHasLink(readOptional(this.#router))
        ? "Atlas is initialized."
        : "Atlas is initialized. Add a Markdown link to .atlas/AGENTS.md in your existing root AGENTS.md.";
    });
  }

  sync() {
    return this.#withWriteLock(() => {
      const location = this.#manifestLocation();
      return this.#write(location, this.#readManifest(location), false)
        ? "Synced guidance from pinned packs." : "Guidance is up to date.";
    });
  }

  add(name: string) {
    return this.#withWriteLock(() => {
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      const pack = resolvePack(name, Object.hasOwn(manifest.packs, name) ? manifest.packs[name] : undefined);
      this.#write(location, { schema: 1, packs: { ...manifest.packs, [name]: pack.version } }, true);
      return `Selected ${name}@${pack.version} and synced guidance.`;
    });
  }

  update() {
    return this.#withWriteLock(() => {
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      const updates: string[] = [];
      const packs = Object.fromEntries(Object.entries(manifest.packs).map(([name, version]) => {
        resolvePack(name, version);
        const next = resolvePack(name).version;
        if (version !== next) updates.push(`${name}: ${version} → ${next}`);
        return [name, next];
      }));
      this.#write(location, { schema: 1, packs }, updates.length > 0);
      return updates.length > 0 ? `Updated bundled pins:\n${updates.join("\n")}` : "Selected packs are current in this Atlas build.";
    });
  }

  doctor(): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    let file = ".atlas";
    try {
      if (!this.#hasDirectory()) throw new Error("Missing .atlas directory. Run atlas init in the project root.");
      file = "atlas.json";
      const location = this.#manifestLocation();
      file = location.label;
      const expected = render(this.#readManifest(location), location.label);
      diagnostics.push({
        ok: true,
        file,
        message: file === "atlas.json"
          ? "All pinned packs are available."
          : "All pinned packs are available. To migrate, move this file to root atlas.json and run atlas sync.",
      });
      file = ".atlas/AGENTS.md";
      const current = readOptional(this.#guidance)?.replaceAll("\r\n", "\n");
      diagnostics.push({
        ok: current === expected,
        file: ".atlas/AGENTS.md",
        message: current === expected
          ? "Generated guidance matches the pins."
          : "Guidance is missing, stale or edited. Review local changes and run atlas sync.",
      });
    } catch (error) {
      diagnostics.push({ ok: false, file, message: error instanceof Error ? error.message : String(error) });
    }
    try {
      const linked = routerHasLink(readOptional(this.#router));
      diagnostics.push({
        ok: linked,
        file: "AGENTS.md",
        message: linked ? "Links to Atlas guidance." : "Add a Markdown link to .atlas/AGENTS.md in the root AGENTS.md.",
      });
    } catch (error) {
      diagnostics.push({ ok: false, file: "AGENTS.md", message: error instanceof Error ? error.message : String(error) });
    }
    return diagnostics;
  }
}

function routerHasLink(markdown: string | undefined) {
  return /\]\((?:\.\/)?\.atlas\/AGENTS\.md\)/.test(markdown ?? "");
}
