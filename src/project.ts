import { mkdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { readBytes, readOptional, replaceFile, stat } from "./files.ts";
import { assertLegacyGuidance, codexConfig, geminiImport, hasClaudeImport, hasLegacyLink, planGuidance, projectRules, renderGuidance, sha256, type GuidanceTarget } from "./guidance.ts";
import { codexHome, detectHosts, registry, userHome, userInstruction, type Scope } from "./host-targets.ts";
import type { RegisteredHost } from "./hosts.ts";
import { duplicateSkillDiagnostics } from "./skills.ts";
import {
  isGithubSubdir, isLocalSourcePath, isSourceAlias, locateDirectPack, packRequest, parseManifest,
  selectPack, type Manifest, type Selection, type SourceSpec,
} from "./manifest.ts";
import { resolveGithubCommit } from "./github.ts";
import { parseLockfile, serializeLockfile, writeCachedPack, type Lockfile } from "./lock.ts";

type ManifestLocation = { path: string; label: string };
export type Diagnostic = { ok: boolean; file: string; message: string; level: "ok" | "warn" | "fail" };

function diagnostic(level: Diagnostic["level"], file: string, message: string): Diagnostic {
  return { ok: level !== "fail", file, message, level };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export class Project {
  readonly #root: string;
  readonly #directory: string;
  readonly #manifest: string;
  readonly #lockfile: string;
  readonly #cache: string;
  readonly #scope: Scope;
  readonly #homeOverride?: string;

  constructor(root: string, scope: Scope = "project", home?: string) {
    this.#scope = scope;
    this.#homeOverride = home;
    this.#root = scope === "user" ? userHome(home) : root;
    this.#directory = join(this.#root, ".atlas");
    const config = scope === "user" ? this.#directory : this.#root;
    this.#manifest = join(config, "atlas.json");
    this.#lockfile = join(config, "atlas.lock.json");
    this.#cache = join(this.#directory, "cache");
  }

  #label(path: string) {
    const label = relative(this.#root, path);
    if (this.#scope === "project") return label;
    return isAbsolute(label) || label === ".." || label.startsWith(`..${sep}`) ? path : `~/${label.split(sep).join("/")}`;
  }

  get #initCommand() {
    return this.#scope === "user" ? "atlas init --scope user" : "atlas init in the project root";
  }

  get #lockMessage() {
    return `Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove ${this.#label(join(this.#directory, ".write-lock"))}, then rerun your command.`;
  }

  hasManifest() {
    return this.#hasDirectory() && stat(this.#manifestLocation().path) !== undefined;
  }

  #hasDirectory() {
    const entry = stat(this.#directory);
    if (entry && !entry.isDirectory()) throw new Error(".atlas must be a real directory.");
    return entry !== undefined;
  }

  #manifestLocation(): ManifestLocation {
    const legacy = join(this.#directory, "atlas.json");
    if (this.#scope === "project" && stat(legacy)) {
      if (stat(this.#manifest)) {
        throw new Error("Both atlas.json and .atlas/atlas.json exist. Reconcile the files and keep the selection in root atlas.json.");
      }
      return { path: legacy, label: ".atlas/atlas.json" };
    }
    return { path: this.#manifest, label: this.#label(this.#manifest) };
  }

  #readManifest(location: ManifestLocation) {
    const raw = readOptional(location.path);
    if (raw === undefined) throw new Error(`Missing ${location.label}. Run ${this.#initCommand}.`);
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
      throw new Error(`Missing .atlas directory. Run ${this.#initCommand}.`);
    }
    const lock = join(this.#directory, ".write-lock");
    try {
      mkdirSync(lock);
    } catch (error) {
      if (stat(lock)) throw new Error(this.#lockMessage);
      throw error;
    }
    try {
      return await action();
    } finally {
      rmdirSync(lock);
    }
  }

  #targetHosts(manifest: Manifest) {
    if (this.#scope === "project") return [];
    const ids = manifest.hosts ?? detectHosts(this.#root, process.env.PATH ?? "", process.cwd(), this.#homeOverride);
    return registry.filter(({ id }) => ids.includes(id));
  }

  #targets(hosts: RegisteredHost[], section: string): GuidanceTarget[] {
    if (this.#scope === "project") return [{ path: join(this.#root, "AGENTS.md"), file: "AGENTS.md", section }];
    const targets = new Map<string, GuidanceTarget>();
    for (const host of hosts) {
      const path = userInstruction(host, this.#root, this.#homeOverride);
      if (!path) continue;
      targets.set(path, { path, file: this.#label(path), section: host.id === "gemini" ? geminiImport : section, whole: host.id === "cline" });
      if (host.id === "gemini") {
        const shared = join(this.#root, ".gemini", "AGENTS.md");
        targets.set(shared, { path: shared, file: this.#label(shared), section });
      }
    }
    return [...targets.values()];
  }

  #codexPath(hosts: RegisteredHost[]) {
    if (hosts.some(({ id }) => id === "codex")) {
      return join(codexHome(this.#root, this.#homeOverride), "config.toml");
    }
  }

  #legacyGuidance() {
    if (this.#scope === "user") return undefined;
    const path = join(this.#directory, "AGENTS.md");
    const current = readOptional(path);
    if (current === undefined) return undefined;
    assertLegacyGuidance(current);
    return path;
  }

  #write(location: ManifestLocation, manifest: Manifest, resolved: Record<string, Selection>, writeManifest: boolean, dryRun = false) {
    const legacy = this.#legacyGuidance();
    const section = renderGuidance(this.#directory, resolved);
    const hosts = this.#targetHosts(manifest);
    const writes = this.#targets(hosts, section).flatMap((target) => {
      const value = planGuidance(target, this.#scope === "user");
      return value === undefined ? [] : [{ path: target.path, value }];
    });
    const configPath = this.#codexPath(hosts);
    const config = configPath === undefined ? undefined : codexConfig(readOptional(configPath));
    const nextLock = serializeLockfile(lockSelections(resolved));
    const existingLock = readOptional(this.#lockfile);
    const messages = [];
    if (legacy) messages.push(dryRun ? "Would move guidance from .atlas/AGENTS.md into AGENTS.md."
      : "Guidance moved from .atlas/AGENTS.md into AGENTS.md.");
    if (configPath !== undefined && config?.replacement !== undefined) {
      messages.push(`${dryRun ? "Would set" : "Set"} project_doc_max_bytes = 65536 in ${this.#label(configPath)}.`);
    }
    const changed = writes.length > 0 || existingLock !== nextLock || messages.length > 0;
    if (dryRun) return { changed, messages };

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
    for (const { path, value } of writes) replaceFile(path, value);
    if (configPath !== undefined && config?.replacement !== undefined) replaceFile(configPath, config.replacement);
    if (legacy) rmSync(legacy);
    return { changed, messages };
  }

  #claudeFiles() {
    const root = join(this.#root, "CLAUDE.md");
    const directory = join(this.#root, ".claude");
    const nested = join(directory, "CLAUDE.md");
    return [
      ...(stat(root) ? [root] : []),
      ...(stat(directory)?.isDirectory() && stat(nested) ? [nested] : []),
    ];
  }

  init() {
    if (!this.#hasDirectory()) mkdirSync(this.#directory, { recursive: true });
    return this.#withWriteLock(async () => {
      const location = this.#manifestLocation();
      const hasManifest = stat(location.path) !== undefined;
      const manifest = hasManifest ? this.#readManifest(location)
        : { schema: 1, packs: { core: (await selectPack(this.#root, undefined, "core")).pack.version } } as const;
      const resolved = await this.#resolve(manifest, this.#readLock());
      const rules = join(this.#directory, "rules");
      if (!stat(rules)) {
        mkdirSync(rules);
        writeFileSync(join(rules, "project.md"), projectRules, { flag: "wx" });
      }
      const { messages } = this.#write(location, manifest, resolved, !hasManifest);
      if (this.#scope === "project" && this.#claudeFiles().length === 0) {
        writeFileSync(join(this.#root, "CLAUDE.md"), "@AGENTS.md\n", { flag: "wx" });
      }
      return ["Atlas is initialized.", ...messages].join("\n");
    });
  }

  sync(offline = false, dryRun = false) {
    const operation = async () => {
      if (!this.#hasDirectory()) throw new Error(`Missing .atlas directory. Run ${this.#initCommand}.`);
      const location = this.#manifestLocation();
      const manifest = this.#readManifest(location);
      const resolved = await this.#resolve(manifest, this.#readLock(), offline);
      const { changed, messages } = this.#write(location, manifest, resolved, false, dryRun);
      const status = changed ? (dryRun ? "Would sync guidance from pinned packs." : "Synced guidance from pinned packs.") : "Guidance is up to date.";
      return [status, ...messages].join("\n");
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
      const { messages } = this.#write(location, next, resolved, true);
      return [`Selected ${name}@${selected.pack.version} and synced guidance.`, ...messages].join("\n");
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
      const { messages } = this.#write(location, next, resolved, true);
      const status = typeof source === "string" ? `Added source ${alias}.` : `Added source ${alias} at commit ${source.ref}.`;
      return [status, ...messages].join("\n");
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
      const { messages } = this.#write(location, { ...manifest, packs }, Object.fromEntries(releases), updates.length > 0);
      const status = updates.length > 0 ? `Updated pack pins:\n${updates.join("\n")}` : "Selected packs are current in the configured sources.";
      return [status, ...messages].join("\n");
    });
  }

  #checkTarget(target: GuidanceTarget) {
    try {
      const drift = planGuidance(target, this.#scope === "user") !== undefined;
      return drift ? diagnostic("fail", target.file, `Generated guidance is missing or stale. Run atlas sync${this.#scope === "user" ? " --scope user" : ""}.`)
        : diagnostic("ok", target.file, "Generated guidance matches the rules and pins.");
    } catch (error) {
      return diagnostic("fail", target.file, errorMessage(error));
    }
  }

  #checkProjectFiles() {
    const diagnostics: Diagnostic[] = [];
    try {
      const current = readBytes(join(this.#root, "AGENTS.md"));
      const bytes = current?.length ?? 0;
      if (bytes > 24000) diagnostics.push(diagnostic("warn", "AGENTS.md", `${bytes} bytes exceeds Antigravity's 24,000-byte per-file limit. Antigravity truncates the file.`));
      if (bytes > 32768) diagnostics.push(diagnostic("warn", "AGENTS.md", `${bytes} bytes exceeds Codex's 32,768-byte default project_doc_max_bytes budget, which also counts nested AGENTS.md files on the current path.`));
      if (current && hasLegacyLink(current)) {
        diagnostics.push(diagnostic("warn", "AGENTS.md", "Remove the old link to .atlas/AGENTS.md. Atlas now renders guidance directly in AGENTS.md."));
      }
    } catch (error) {
      diagnostics.push(diagnostic("fail", "AGENTS.md", errorMessage(error)));
    }
    const legacy = join(this.#directory, "AGENTS.md");
    if (stat(this.#directory)?.isDirectory()) {
      try {
        if (this.#legacyGuidance()) diagnostics.push(diagnostic("warn", this.#label(legacy), "Run atlas sync to move generated guidance into AGENTS.md."));
      } catch (error) {
        diagnostics.push(diagnostic("fail", this.#label(legacy), errorMessage(error)));
      }
    }
    try {
      const files = this.#claudeFiles();
      const bridge = files.find((path) => hasClaudeImport(readOptional(path) ?? "", this.#label(path) !== "CLAUDE.md"));
      diagnostics.push(bridge ? diagnostic("ok", this.#label(bridge), "Imports root AGENTS.md.")
        : diagnostic("fail", files[0] ? this.#label(files[0]) : "CLAUDE.md",
          "Add @AGENTS.md to root CLAUDE.md, or @../AGENTS.md to .claude/CLAUDE.md. Without an import, Claude Code reads AGENTS.md only when no CLAUDE.md exists."));
    } catch (error) {
      diagnostics.push(diagnostic("fail", "CLAUDE.md", errorMessage(error)));
    }
    return diagnostics;
  }

  #checkUserHosts(hosts: RegisteredHost[]) {
    const diagnostics: Diagnostic[] = [];
    if (hosts.length === 0) diagnostics.push(diagnostic("warn", this.#label(this.#manifest), "No user guidance hosts selected. Run atlas hosts --scope user to inspect detection or set hosts in the manifest."));
    for (const host of hosts) {
      if (!host.userInstruction) diagnostics.push(diagnostic("warn", host.id, `${host.name} is unsupported for user guidance. ${host.notes}`));
    }
    const path = this.#codexPath(hosts);
    if (path !== undefined) {
      const file = this.#label(path);
      try {
        const config = codexConfig(readOptional(path));
        if (config.bytes === undefined) diagnostics.push(diagnostic("warn", file, "Run atlas sync --scope user to set project_doc_max_bytes = 65536."));
        else if (config.bytes < 65536) diagnostics.push(diagnostic("warn", file, `project_doc_max_bytes is ${config.bytes}. Increase it to at least 65536 to allow more guidance.`));
        else diagnostics.push(diagnostic("ok", file, "project_doc_max_bytes allows at least 65536 bytes."));
      } catch (error) {
        diagnostics.push(diagnostic("fail", file, errorMessage(error)));
      }
    }
    return diagnostics;
  }

  async doctor(): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    let file = this.#label(this.#directory);
    try {
      if (!this.#hasDirectory()) throw new Error(`Missing .atlas directory. Run ${this.#initCommand}.`);
      const writeLock = join(this.#directory, ".write-lock");
      if (stat(writeLock)) diagnostics.push(diagnostic("fail", this.#label(writeLock), this.#lockMessage));
      file = this.#label(this.#manifest);
      const location = this.#manifestLocation();
      const lockFile = this.#label(this.#lockfile);
      file = lockFile;
      const lock = this.#readLock();
      file = location.label;
      const manifest = this.#readManifest(location);
      const resolved = await this.#resolve(manifest, lock, true);
      const available = "All pinned packs are available.";
      diagnostics.push(diagnostic("ok", file, file === ".atlas/atlas.json"
        ? `${available} To migrate, move this file to root atlas.json and run atlas sync.` : available));
      const lockMatches = lock !== undefined && serializeLockfile(lock) === serializeLockfile(lockSelections(resolved));
      diagnostics.push(lockMatches ? diagnostic("ok", lockFile, "Lock matches the selected packs.")
        : diagnostic("fail", lockFile, `Lock is missing or stale. Run atlas sync${this.#scope === "user" ? " --scope user" : ""}.`));
      file = this.#label(join(this.#directory, "rules"));
      const section = renderGuidance(this.#directory, resolved);
      const hosts = this.#targetHosts(manifest);
      diagnostics.push(...this.#targets(hosts, section).map((target) => this.#checkTarget(target)));
      if (this.#scope === "user") diagnostics.push(...this.#checkUserHosts(hosts));
    } catch (error) {
      diagnostics.push(diagnostic("fail", file, errorMessage(error)));
    }
    if (this.#scope === "project") {
      diagnostics.push(...this.#checkProjectFiles().filter((item) =>
        !diagnostics.some(({ file, message }) => file === item.file && message === item.message)));
    }
    try {
      diagnostics.push(...duplicateSkillDiagnostics(this.#root, this.#scope, this.#homeOverride));
    } catch (error) {
      diagnostics.push(diagnostic("fail", "skills", errorMessage(error)));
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
