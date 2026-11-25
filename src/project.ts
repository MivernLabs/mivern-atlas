import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolvePack } from "./catalog.ts";

type Manifest = { schema: 1; packs: Record<string, string> };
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

function parseManifest(raw: string): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(".atlas/atlas.json is not valid JSON.");
  }
  if (!value || typeof value !== "object" || !("schema" in value) || value.schema !== 1 ||
      !("packs" in value) || !value.packs || typeof value.packs !== "object" || Array.isArray(value.packs)) {
    throw new Error(".atlas/atlas.json must have schema 1 and a packs object.");
  }
  const unsupported = Object.keys(value).find((key) => key !== "schema" && key !== "packs");
  if (unsupported !== undefined) {
    throw new Error(`Unsupported manifest field "${unsupported}". Check .atlas/atlas.json or use a compatible Atlas build.`);
  }
  const pins: [string, string][] = [];
  for (const [name, version] of Object.entries(value.packs)) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error(`Invalid pack pin in .atlas/atlas.json: ${name}.`);
    }
    pins.push([name, version]);
  }
  return { schema: 1, packs: Object.fromEntries(pins) };
}

function render(manifest: Manifest) {
  const packs = Object.entries(manifest.packs).sort(([left], [right]) => left.localeCompare(right, "en"));
  const sections = packs.map(([name, version]) => {
    const pack = resolvePack(name, version);
    return `<!-- ${name}@${version} -->\n\n${pack.markdown.trim()}`;
  });
  const body = [
    "# Atlas guidance",
    "Generated from .atlas/atlas.json. Put project-specific instructions in the root AGENTS.md.",
    ...sections,
  ].join("\n\n") + "\n";
  return `<!-- atlas-generated: sha256=${sha256(body)} -->\n${body}`;
}

export class Project {
  readonly #directory: string;
  readonly #manifest: string;
  readonly #guidance: string;
  readonly #router: string;

  constructor(root: string) {
    this.#directory = join(root, ".atlas");
    this.#manifest = join(this.#directory, "atlas.json");
    this.#guidance = join(this.#directory, "AGENTS.md");
    this.#router = join(root, "AGENTS.md");
  }

  #hasDirectory() {
    const entry = stat(this.#directory);
    if (entry && !entry.isDirectory()) throw new Error(".atlas must be a real directory.");
    return entry !== undefined;
  }

  #readManifest() {
    if (!this.#hasDirectory()) throw new Error("Missing .atlas directory. Run atlas init in the project root.");
    const raw = readOptional(this.#manifest);
    if (raw === undefined) throw new Error("Missing .atlas/atlas.json. Run atlas init in the project root.");
    return parseManifest(raw);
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

  #write(manifest: Manifest, writeManifest: boolean) {
    const guidance = render(manifest);
    const current = readOptional(this.#guidance)?.replaceAll("\r\n", "\n");
    if (current !== undefined && current !== guidance) {
      const marker = header.exec(current);
      if (!marker || sha256(current.slice(marker[0].length)) !== marker[1]) {
        throw new Error(".atlas/AGENTS.md has local edits or is unmanaged. Save its changes outside that file before regenerating.");
      }
    }
    const serialized = JSON.stringify(manifest, null, 2) + "\n";
    if (writeManifest && readOptional(this.#manifest) !== serialized) replaceFile(this.#manifest, serialized);
    if (current !== guidance) replaceFile(this.#guidance, guidance);
    return current !== guidance;
  }

  init() {
    if (!this.#hasDirectory()) mkdirSync(this.#directory, { recursive: true });
    return this.#withWriteLock(() => {
      const routerEntry = stat(this.#router);
      if (routerEntry && !routerEntry.isFile()) throw new Error("AGENTS.md must be a regular file.");
      const hasManifest = stat(this.#manifest) !== undefined;
      const manifest = hasManifest ? this.#readManifest() : { schema: 1, packs: { core: resolvePack("core").version } } as const;
      this.#write(manifest, !hasManifest);
      if (!routerEntry) writeFileSync(this.#router, router, { flag: "wx" });
      return routerHasLink(readOptional(this.#router))
        ? "Atlas is initialized."
        : "Atlas is initialized. Add a Markdown link to .atlas/AGENTS.md in your existing root AGENTS.md.";
    });
  }

  sync() {
    return this.#withWriteLock(() =>
      this.#write(this.#readManifest(), false) ? "Synced guidance from pinned packs." : "Guidance is up to date.",
    );
  }

  add(name: string) {
    return this.#withWriteLock(() => {
      const manifest = this.#readManifest();
      const pack = resolvePack(name, Object.hasOwn(manifest.packs, name) ? manifest.packs[name] : undefined);
      this.#write({ schema: 1, packs: { ...manifest.packs, [name]: pack.version } }, true);
      return `Selected ${name}@${pack.version} and synced guidance.`;
    });
  }

  update() {
    return this.#withWriteLock(() => {
      const manifest = this.#readManifest();
      const updates: string[] = [];
      const packs = Object.fromEntries(Object.entries(manifest.packs).map(([name, version]) => {
        resolvePack(name, version);
        const next = resolvePack(name).version;
        if (version !== next) updates.push(`${name}: ${version} → ${next}`);
        return [name, next];
      }));
      this.#write({ schema: 1, packs }, updates.length > 0);
      return updates.length > 0 ? `Updated bundled pins:\n${updates.join("\n")}` : "Selected packs are current in this Atlas build.";
    });
  }

  doctor(): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    try {
      const expected = render(this.#readManifest());
      diagnostics.push({ ok: true, file: ".atlas/atlas.json", message: "All pinned packs are available." });
      const current = readOptional(this.#guidance)?.replaceAll("\r\n", "\n");
      diagnostics.push({
        ok: current === expected,
        file: ".atlas/AGENTS.md",
        message: current === expected
          ? "Generated guidance matches the pins."
          : "Guidance is missing, stale or edited. Review local changes and run atlas sync.",
      });
    } catch (error) {
      diagnostics.push({ ok: false, file: ".atlas", message: error instanceof Error ? error.message : String(error) });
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
