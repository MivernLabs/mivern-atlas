import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  isGithubSubdir, isLocalSourcePath, isSourceAlias, locateDirectPack, packRequest, parseManifest,
  selectPack, type Manifest, type Selection, type SourceSpec,
} from "./manifest.ts";
import { resolveGithubCommit } from "./github.ts";
import { parseLockfile, serializeLockfile, writeCachedPack, type Lockfile } from "./lock.ts";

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

function render(resolved: Record<string, Selection>, label: string) {
  const packs = Object.entries(resolved).sort(([left], [right]) => left.localeCompare(right, "en"));
  const sections = packs.map(([name, { pack }]) => {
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
  readonly #lockfile: string;
  readonly #cache: string;
  readonly #guidance: string;
  readonly #router: string;

  constructor(root: string) {
    this.#root = root;
    this.#directory = join(root, ".atlas");
    this.#manifest = join(root, "atlas.json");
    this.#legacyManifest = join(this.#directory, "atlas.json");
    this.#guidance = join(this.#directory, "AGENTS.md");
    this.#router = join(root, "AGENTS.md");
    this.#lockfile = join(root, "atlas.lock.json");
    this.#cache = join(this.#directory, "cache");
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

  #readLock(): Lockfile | undefined {
    const raw = readOptional(this.#lockfile);
    return raw === undefined ? undefined : parseLockfile(raw);
  }

  async #select(manifest: Manifest, name: string, lock: Lockfile | undefined, offline = false) {
    const pin = manifest.packs[name];
    if (pin === undefined) throw new Error(`Missing selection for "${name}".`);
    const locked = lock && Object.hasOwn(lock.packs, name) ? lock.packs[name] : undefined;
    const current = await selectPack(this.#root, manifest.sources, name, pin, { locked, cache: this.#cache, offline });
    if (locked?.version === current.lock.version && locked.source === current.lock.source &&
        locked.commit === current.lock.commit && locked.sha256 !== current.lock.sha256) {
      throw new Error(`Checksum for ${name}@${current.lock.version} differs from atlas.lock.json. Restore the locked content.`);
    }
    return current;
  }

  async #resolve(manifest: Manifest, lock: Lockfile | undefined, offline = false, overrides?: Record<string, Selection>) {
    const result: [string, Selection][] = [];
    for (const name of Object.keys(manifest.packs)) {
      const override = overrides && Object.hasOwn(overrides, name) ? overrides[name] : undefined;
      result.push([name, override ?? await this.#select(manifest, name, lock, offline)]);
    }
    return Object.fromEntries(result);
  }

  async #withWriteLock<T>(action: () => Promise<T>): Promise<T> {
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
      return await action();
    } finally {
      rmdirSync(lock);
    }
  }

  #write(location: ManifestLocation, manifest: Manifest, resolved: Record<string, Selection>, writeManifest: boolean, dryRun = false) {
    const guidance = render(resolved, location.label);
    const current = readOptional(this.#guidance)?.replaceAll("\r\n", "\n");
    if (current !== undefined && current !== guidance && !isManaged(current)) {
      throw new Error(editedGuidance);
    }
    const nextLock = serializeLockfile(lockSelections(resolved));
    const existingLock = readOptional(this.#lockfile);
    if (dryRun) return current !== guidance || existingLock !== nextLock;
    const sourced = Object.values(resolved).filter((selection) => selection.lock.source !== "atlas");
    if (sourced.length > 0) {
      const entry = stat(this.#cache);
      if (entry && !entry.isDirectory()) throw new Error(".atlas/cache must be a real directory.");
      if (!entry) mkdirSync(this.#cache, { mode: 0o700 });
      const ignore = join(this.#cache, ".gitignore");
      if (!stat(ignore)) writeFileSync(ignore, "*\n", { flag: "wx" });
      for (const selection of sourced) writeCachedPack(this.#cache, selection.lock, selection.pack.markdown);
    }
    const serialized = JSON.stringify(manifest, null, 2) + "\n";
    if (writeManifest && readOptional(location.path) !== serialized) replaceFile(location.path, serialized);
    if (existingLock !== nextLock) replaceFile(this.#lockfile, nextLock);
    if (current !== guidance) replaceFile(this.#guidance, guidance);
    return current !== guidance;
  }

  init() {
    if (!this.#hasDirectory()) mkdirSync(this.#directory, { recursive: true });
    return this.#withWriteLock(async () => {
      const routerEntry = stat(this.#router);
      if (routerEntry && !routerEntry.isFile()) throw new Error("AGENTS.md must be a regular file.");
      const location = this.#manifestLocation();
      const hasManifest = stat(location.path) !== undefined;
      const manifest = hasManifest ? this.#readManifest(location)
        : { schema: 1, packs: { core: (await selectPack(this.#root, undefined, "core")).pack.version } } as const;
      const resolved = await this.#resolve(manifest, this.#readLock());
      this.#write(location, manifest, resolved, !hasManifest);
      if (!routerEntry) writeFileSync(this.#router, router, { flag: "wx" });
      const claude = join(this.#root, "CLAUDE.md");
      const claudeDirectory = join(this.#root, ".claude");
      if (!stat(claude) && (!stat(claudeDirectory)?.isDirectory() || !stat(join(claudeDirectory, "CLAUDE.md")))) {
        writeFileSync(claude, "@AGENTS.md\n", { flag: "wx" });
      }
      return routerHasLink(readOptional(this.#router))
        ? "Atlas is initialized."
        : "Atlas is initialized. Add a Markdown link to .atlas/AGENTS.md in your existing root AGENTS.md.";
    });
  }

  sync(offline = false, dryRun = false) {
    const operation = async () => {
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      const resolved = await this.#resolve(manifest, this.#readLock(), offline);
      const changed = this.#write(location, manifest, resolved, false, dryRun);
      return changed ? (dryRun ? "Would sync guidance from pinned packs." : "Synced guidance from pinned packs.") : "Guidance is up to date.";
    };
    return dryRun ? operation() : this.#withWriteLock(operation);
  }

  add(request: string) {
    return this.#withWriteLock(async () => {
      const location = this.#manifestLocation();
      let manifest = this.#readManifest(location);
      const lock = this.#readLock();
      let selection: { name: string; version?: string };
      if (request.endsWith(".json")) {
        const direct = locateDirectPack(this.#root, request);
        const alias = `local-${sha256(direct.path).slice(0, 12)}`;
        const sources = { ...manifest.sources };
        if (Object.hasOwn(sources, alias) && sources[alias] !== direct.path) {
          throw new Error(`Source alias "${alias}" is already in use.`);
        }
        sources[alias] = direct.path;
        manifest = { ...manifest, sources };
        selection = { name: `${alias}/${direct.descriptor.name}`, version: direct.descriptor.version };
      } else {
        selection = packRequest(request);
      }
      const { name, version } = selection;
      const existing = Object.hasOwn(manifest.packs, name) ? manifest.packs[name] : undefined;
      const existingVersion = typeof existing === "string" ? existing : existing?.version;
      const selected = existing !== undefined && (version === undefined || version === existingVersion)
        ? await this.#select(manifest, name, lock)
        : await selectPack(this.#root, manifest.sources, name, undefined, { version });
      const next = { ...manifest, packs: { ...manifest.packs, [name]: selected.pin } };
      const resolved = await this.#resolve(next, lock, false, { [name]: selected });
      this.#write(location, next, resolved, true);
      return `Selected ${name}@${selected.pack.version} and synced guidance.`;
    });
  }

  addSource(alias: string, target: string, ref?: string, path?: string) {
    return this.#withWriteLock(async () => {
      if (!isSourceAlias(alias)) throw new Error("Source aliases use lowercase letters, digits and hyphens.");
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      if (manifest.sources && Object.hasOwn(manifest.sources, alias)) {
        throw new Error(`Source "${alias}" already exists in atlas.json.`);
      }
      let source: SourceSpec;
      if (ref !== undefined || path !== undefined || target.startsWith("https://")) {
        if (!ref) throw new Error("Pass --ref with a GitHub commit, tag or branch.");
        if (path !== undefined && !isGithubSubdir(path)) throw new Error("--path must be a repository-relative directory.");
        const commit = await resolveGithubCommit({ repo: target, ref, path });
        source = { repo: target.replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "").replace(/\.git$/, "").toLowerCase(), ref: commit,
          ...(path === undefined ? {} : { path }) };
      } else {
        if (!isLocalSourcePath(target)) throw new Error("Use a relative local source path or an HTTPS GitHub repository.");
        source = target;
      }
      const next = { ...manifest, sources: { ...manifest.sources, [alias]: source } };
      const resolved = await this.#resolve(next, this.#readLock());
      this.#write(location, next, resolved, true);
      return typeof source === "string" ? `Added source ${alias}.` : `Added source ${alias} at commit ${source.ref}.`;
    });
  }

  update() {
    return this.#withWriteLock(async () => {
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      const previous = await this.#resolve(manifest, this.#readLock());
      const releases: [string, Selection][] = [];
      const updates: string[] = [];
      for (const [name, selected] of Object.entries(previous)) {
        const next = await selectPack(this.#root, manifest.sources, name);
        if (selected.pack.version !== next.pack.version) updates.push(`${name}: ${selected.pack.version} → ${next.pack.version}`);
        releases.push([name, next.pack.version === selected.pack.version ? selected : next]);
      }
      const packs = Object.fromEntries(releases.map(([name, result]) => [name, result.pin]));
      this.#write(location, { ...manifest, packs }, Object.fromEntries(releases), updates.length > 0);
      return updates.length > 0 ? `Updated pack pins:\n${updates.join("\n")}` : "Selected packs are current in the configured sources.";
    });
  }

  async doctor(): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    let file = ".atlas";
    try {
      if (!this.#hasDirectory()) throw new Error("Missing .atlas directory. Run atlas init in the project root.");
      if (stat(join(this.#directory, ".write-lock"))) {
        diagnostics.push({ ok: false, file: ".atlas/.write-lock", message: writeLockMessage });
      }
      file = "atlas.json";
      const location = this.#manifestLocation();
      file = "atlas.lock.json";
      const lock = this.#readLock();
      file = location.label;
      const resolved = await this.#resolve(this.#readManifest(location), lock, true);
      const expected = render(resolved, location.label);
      diagnostics.push({
        ok: true,
        file,
        message: file === "atlas.json"
          ? "All pinned packs are available."
          : "All pinned packs are available. To migrate, move this file to root atlas.json and run atlas sync.",
      });
      const lockMatches = lock !== undefined && serializeLockfile(lock) === serializeLockfile(lockSelections(resolved));
      diagnostics.push({
        ok: lockMatches,
        file: "atlas.lock.json",
        message: lockMatches ? "Lock matches the selected packs." : "Lock is missing or stale. Run atlas sync.",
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

function lockSelections(resolved: Record<string, Selection>): Lockfile {
  return {
    schema: 1,
    packs: Object.fromEntries(Object.entries(resolved).map(([name, selection]) => [name, selection.lock])),
  };
}

function routerHasLink(markdown: string | undefined) {
  return /\]\((?:\.\/)?\.atlas\/AGENTS\.md\)/.test(markdown ?? "");
}
