import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseManifest, selectPack, type Manifest } from "./manifest.ts";

type ManifestLocation = { path: string; label: "atlas.json" | ".atlas/atlas.json" };
type Diagnostic = { ok: boolean; file: string; message: string };

const router = "# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n";
const header = /^<!-- atlas-generated: sha256=([a-f0-9]{64}) -->\n/;

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function isManaged(guidance: string) {
  const marker = header.exec(guidance);
  return marker !== null && sha256(guidance.slice(marker[0].length)) === marker[1];
}

const editedGuidance = ".atlas/AGENTS.md has local edits or is unmanaged. Move it to a backup path, copy any intended instructions to your root AGENTS.md, then run atlas sync.";
const writeLockMessage = "Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove .atlas/.write-lock, then rerun your command.";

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

function render(root: string, manifest: Manifest, label: string) {
  const packs = Object.entries(manifest.packs).sort(([left], [right]) => left.localeCompare(right, "en"));
  const sections = packs.map(([name, pin]) => {
    const { pack } = selectPack(root, manifest.sources, name, pin);
    return `<!-- ${name}@${pack.version} -->\n\n${pack.markdown.replaceAll("\r\n", "\n").trim()}`;
  });
  const body = [
    "# Atlas guidance",
    `Generated from ${label}. Put project-specific instructions in the root AGENTS.md.`,
    ...sections,
  ].join("\n\n") + "\n";
  return `<!-- atlas-generated: sha256=${sha256(body)} -->\n${body}`;
}

export class Project {
  readonly #root: string;
  readonly #directory: string;
  readonly #manifest: string;
  readonly #legacyManifest: string;
  readonly #guidance: string;
  readonly #router: string;

  constructor(root: string) {
    this.#root = root;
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
      if (stat(lock)) throw new Error(writeLockMessage);
      throw error;
    }
    try {
      return action();
    } finally {
      rmdirSync(lock);
    }
  }

  #write(location: ManifestLocation, manifest: Manifest, writeManifest: boolean) {
    const guidance = render(this.#root, manifest, location.label);
    const current = readOptional(this.#guidance)?.replaceAll("\r\n", "\n");
    if (current !== undefined && current !== guidance && !isManaged(current)) {
      throw new Error(editedGuidance);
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
      const manifest = hasManifest ? this.#readManifest(location) : { schema: 1, packs: { core: selectPack(this.#root, undefined, "core").pack.version } } as const;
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
      const existing = Object.hasOwn(manifest.packs, name) ? manifest.packs[name] : undefined;
      const { pack, pin } = selectPack(this.#root, manifest.sources, name, existing);
      this.#write(location, { ...manifest, packs: { ...manifest.packs, [name]: pin } }, true);
      return `Selected ${name}@${pack.version} and synced guidance.`;
    });
  }

  update() {
    return this.#withWriteLock(() => {
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      const updates: string[] = [];
      const packs = Object.fromEntries(Object.entries(manifest.packs).map(([name, pin]) => {
        const current = selectPack(this.#root, manifest.sources, name, pin).pack.version;
        const next = selectPack(this.#root, manifest.sources, name);
        if (current !== next.pack.version) updates.push(`${name}: ${current} → ${next.pack.version}`);
        return [name, next.pin];
      }));
      this.#write(location, { ...manifest, packs }, updates.length > 0);
      return updates.length > 0 ? `Updated pack pins:\n${updates.join("\n")}` : "Selected packs are current in the configured sources.";
    });
  }

  doctor(): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    let file = ".atlas";
    try {
      if (!this.#hasDirectory()) throw new Error("Missing .atlas directory. Run atlas init in the project root.");
      if (stat(join(this.#directory, ".write-lock"))) {
        diagnostics.push({ ok: false, file: ".atlas/.write-lock", message: writeLockMessage });
      }
      file = "atlas.json";
      const location = this.#manifestLocation();
      file = location.label;
      const expected = render(this.#root, this.#readManifest(location), location.label);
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
          : current === undefined || isManaged(current)
            ? "Generated guidance is missing or stale. Run atlas sync."
            : editedGuidance,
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
