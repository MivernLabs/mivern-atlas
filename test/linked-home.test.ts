import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { anchorRoute, contains, pathValue } from "../src/paths.ts";
import { directory, removeFixtures } from "./support/homes.ts";

// Each case here builds its own linked home, so it runs the same way on every
// platform. The shared suites also repeat their cases through a linked home.
const cli = join(import.meta.dir, "..", "src", "cli.ts");
const instructions = "---\nname: review-check\ndescription: Review a bounded change.\n---\n\nReview the diff.\n";

afterEach(removeFixtures);

// A real home and a link to it, the way /home can lead to /var/home.
function linkedHome() {
  const real = directory("atlas-linked-home-");
  const link = join(directory("atlas-link-"), "home");
  symlinkSync(real, link, "dir");
  return { real, link };
}

function profile(home: string, hosts: string[]) {
  mkdirSync(join(home, ".atlas"), { recursive: true });
  writeFileSync(join(home, ".atlas/atlas.json"), JSON.stringify({ schema: 1, packs: {}, hosts }));
}

function skill(parent: string) {
  const folder = join(parent, "review-check");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), instructions);
  return folder;
}

function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd, env: { ...process.env, PATH: "", CODEX_HOME: "", COPILOT_HOME: "", ...env },
    });
    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  };
}

function json(path: string) {
  return JSON.parse(readFileSync(path, "utf8"));
}

test("path values relate a physical path to a home spelled through a link", () => {
  const { real, link } = linkedHome();
  const outside = directory("atlas-outside-");
  mkdirSync(join(real, "work/real-shared"), { recursive: true });
  symlinkSync("real-shared", join(real, "work/shared"), "dir");
  symlinkSync(outside, join(real, "escape"), "dir");
  const home = pathValue(link);
  expect(home).toEqual({ written: link, resolved: real });
  expect(anchorRoute(home, join(link, "work/shared"))).toBe("work/shared");
  expect(anchorRoute(home, join(real, "work/shared"))).toBe("work/shared");
  const alias = join(directory("atlas-alias-"), "me");
  symlinkSync(real, alias, "dir");
  expect(anchorRoute(home, join(alias, ".agents/skills/review-check"))).toBe(".agents/skills/review-check");
  expect(contains(home, pathValue(join(link, "work/shared")))).toBe(true);
  expect(contains(home, pathValue(join(link, "escape")))).toBe(false);
  expect(contains(home, pathValue(join(alias, "work")))).toBe(false);
});

test("a CODEX_HOME spelled through a linked home but resolving outside it is ignored", () => {
  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  const outside = directory("atlas-outside-");
  profile(link, ["codex"]);
  symlinkSync(outside, join(real, "escape"), "dir");
  for (const configured of [join(link, "escape"), "escape"]) {
    const run = runner(cwd, { CODEX_HOME: configured });
    const synced = run("sync", "--scope", "user", "--home", link);
    expect(synced.stderr).toBe("");
    expect(synced.code).toBe(0);
    expect(existsSync(join(outside, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(outside, "config.toml"))).toBe(false);
    expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("<!-- atlas:begin");
    const hosts = run("hosts", "--scope", "user", "--home", link, "--json");
    expect(JSON.parse(hosts.stdout)).toContainEqual(expect.objectContaining({ id: "codex", instructionFile: join(link, ".codex/AGENTS.md") }));
  }
});

test("a host home through a link inside a linked home cannot reach a reserved .agents path", () => {
  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  profile(link, ["codex", "copilot"]);
  mkdirSync(join(real, ".agents"));
  symlinkSync(".agents", join(real, "linked"), "dir");
  for (const env of [{ COPILOT_HOME: "linked" }, { CODEX_HOME: join(link, "linked") }, { CODEX_HOME: join(link, ".agents/codex") }]) {
    const refused = runner(cwd, env)("sync", "--scope", "user", "--home", link);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("Refusing reserved destination");
  }

  // A linked .agents folder hides its name from the resolved path.
  rmSync(join(real, "linked"));
  rmSync(join(real, ".agents"), { recursive: true });
  mkdirSync(join(real, "dotfiles/agents"), { recursive: true });
  symlinkSync("dotfiles/agents", join(real, ".agents"), "dir");
  symlinkSync("dotfiles/agents", join(real, "alias"), "dir");
  for (const env of [{ COPILOT_HOME: "dotfiles/agents" }, { COPILOT_HOME: join(link, "alias") }, { CODEX_HOME: "alias" }]) {
    const refused = runner(cwd, env)("sync", "--scope", "user", "--home", link);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("Refusing reserved destination");
  }
  expect(existsSync(join(real, "dotfiles/agents/copilot-instructions.md"))).toBe(false);
  expect(existsSync(join(real, "dotfiles/agents/AGENTS.md"))).toBe(false);
});

test("legacy skill routes keep their recorded host route through a linked home and .agents link", () => {
  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  skill(cwd);
  mkdirSync(join(real, "dotfiles/agents"), { recursive: true });
  symlinkSync("dotfiles/agents", join(real, ".agents"), "dir");
  const run = runner(cwd);
  const scope = ["--scope", "user", "--home", link];
  expect(run("skill", "add", "./review-check", ...scope, "--host", "codex").code).toBe(0);
  const state = join(real, ".atlas");
  const installs = join(state, "skill-installs.json");
  expect(json(installs).skills["review-check"]).toEqual([expect.objectContaining({
    requested: ".agents/skills/review-check", destination: "dotfiles/agents/skills/review-check",
  })]);

  // Older versions stored absolute routes: the host route as spelled and its resolved destination.
  const legacy = [
    [join(link, ".agents/skills/review-check"), join(real, "dotfiles/agents/skills/review-check")],
    [join(real, ".agents/skills/review-check"), join(real, "dotfiles/agents/skills/review-check")],
    [join(link, ".agents/skills/review-check"), join(link, ".agents/skills/review-check")],
  ];
  for (const [requested, destination] of legacy) {
    const lockPath = join(state, "atlas.skills.lock.json");
    const lock = json(lockPath);
    lock.skills["review-check"].paths = [{ requested, destination }];
    writeFileSync(lockPath, JSON.stringify(lock));
    rmSync(installs);
    const synced = run("sync", ...scope);
    expect(synced.stderr).toBe("");
    expect(synced.code).toBe(0);
    expect(synced.stdout).not.toContain("Skipped legacy skill paths outside this home.");
    expect(synced.stdout).not.toContain("recorded route changed");
    expect(json(installs).skills["review-check"]).toEqual([expect.objectContaining({
      requested: ".agents/skills/review-check", destination: "dotfiles/agents/skills/review-check",
    })]);
    expect(readFileSync(lockPath, "utf8")).not.toContain("paths");
    expect(run("doctor", ...scope).code).toBe(0);
  }
});

test("a skill added through a linked folder keeps its spelled source in both scopes", () => {
  const project = directory("atlas-project-");
  skill(join(project, "real-shared"));
  symlinkSync("real-shared", join(project, "shared"), "dir");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  const add = ["skill", "add", "./shared/review-check", "--host", "codex"];
  expect(run(...add).code).toBe(0);
  expect(json(join(project, "atlas.skills.lock.json")).skills["review-check"].source).toBe("path:shared/review-check");
  rmSync(join(project, ".atlas/skill-cache"), { recursive: true });
  expect(run("sync").code).toBe(0);
  expect(run(...add).stdout).toContain("current:");

  const { real, link } = linkedHome();
  const work = join(real, "work");
  skill(join(work, "real-shared"));
  symlinkSync("real-shared", join(work, "shared"), "dir");
  profile(link, ["codex"]);
  const user = runner(work);
  const scope = ["--scope", "user", "--home", link];
  expect(user(...add, ...scope).code).toBe(0);
  const state = join(real, ".atlas");
  expect(json(join(state, "atlas.skills.json")).skills["review-check"].request).toBe("./work/shared/review-check");
  expect(json(join(state, "atlas.skills.lock.json")).skills["review-check"].source).toBe("path:work/shared/review-check");
  // Without the cache, sync reads the skill again from its recorded source.
  rmSync(join(state, "skill-cache"), { recursive: true });
  const synced = runner(project)("sync", ...scope);
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  expect(user(...add, ...scope).stdout).toContain("current:");
});

test("a dangling or looping host home outside an explicit home is ignored with a warning", () => {
  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  const outside = directory("atlas-outside-");
  profile(link, ["codex", "copilot"]);
  symlinkSync(join(outside, "missing"), join(outside, "dangling"));
  symlinkSync("loop", join(outside, "loop"));
  for (const target of ["dangling", "loop"]) {
    const configured = join(outside, target);
    const run = runner(cwd, { CODEX_HOME: configured, COPILOT_HOME: configured });
    const synced = run("sync", "--scope", "user", "--home", link);
    expect(synced.stderr).toBe("");
    expect(synced.code).toBe(0);
    expect(synced.stdout).toContain(`Ignored CODEX_HOME ${configured} because it cannot be resolved and is outside the selected home.`);
    expect(synced.stdout).toContain(`Ignored COPILOT_HOME ${configured}`);
    expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("<!-- atlas:begin");
    expect(readFileSync(join(real, ".copilot/copilot-instructions.md"), "utf8")).toContain("<!-- atlas:begin");
    const hosts = run("hosts", "--scope", "user", "--home", link, "--json");
    expect(hosts.code).toBe(0);
    expect(JSON.parse(hosts.stdout)).toContainEqual(expect.objectContaining({ id: "codex", instructionFile: join(link, ".codex/AGENTS.md") }));
    const doctor = run("doctor", "--scope", "user", "--home", link, "--json");
    expect(doctor.code).toBe(0);
    expect(JSON.parse(doctor.stdout)).toContainEqual(expect.objectContaining({ level: "warn", message: expect.stringContaining("Ignored CODEX_HOME") }));
  }

  // Inside the home Atlas cannot tell where the override leads, so it refuses to write through it.
  symlinkSync("missing", join(real, "dangling"));
  const inside = runner(cwd, { CODEX_HOME: "dangling" });
  const refused = inside("sync", "--scope", "user", "--home", link);
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain("Cannot resolve");
  expect(inside("hosts", "--scope", "user", "--home", link, "--json").code).toBe(0);
});

test("a source added from the real home path is stored relative to the linked home", () => {
  const { real, link } = linkedHome();
  const work = join(real, "work");
  const pack = join(work, "personal/packs/habits");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "1.0.0.md"), "# Personal habits\n");
  profile(link, ["codex"]);
  const run = runner(work);
  const scope = ["--scope", "user", "--home", link];
  const added = run("source", "add", "personal", "./personal/packs", ...scope);
  expect(added.stderr).toBe("");
  expect(added.code).toBe(0);
  expect(json(join(real, ".atlas/atlas.json")).sources).toEqual({ personal: "work/personal/packs" });
  expect(run("add", "personal/habits", ...scope).code).toBe(0);
  expect(readFileSync(join(realpathSync(link), ".codex/AGENTS.md"), "utf8")).toContain("# Personal habits\n");
  const doctor = run("doctor", ...scope);
  expect(doctor.stderr).toBe("");
  expect(doctor.code).toBe(0);
});

const root = process.getuid?.() === 0;

function selectionDigest(request: string, from?: string) {
  return createHash("sha256").update(JSON.stringify([request, null, null, null, from ?? null])).digest("hex");
}

// Rewrite a personal skill record the way an earlier Atlas stored it.
function recordSkill(state: string, installed: string, name: string, selection: { request: string; from?: string }, source: string) {
  const selections = json(join(state, "atlas.skills.json"));
  selections.skills[name] = { ...selections.skills[name], ...selection };
  writeFileSync(join(state, "atlas.skills.json"), JSON.stringify(selections));
  const lock = json(join(state, "atlas.skills.lock.json"));
  Object.assign(lock.skills[name], { source, selection: selectionDigest(selection.request, selection.from) });
  writeFileSync(join(state, "atlas.skills.lock.json"), JSON.stringify(lock));
  const marker = join(installed, ".atlas-skill.json");
  writeFileSync(marker, JSON.stringify({ ...json(marker), source }) + "\n");
  rmSync(join(state, "skill-cache"), { recursive: true });
}

test("skill sources stored from the resolved home read back without the cache", () => {
  const base = directory("atlas-depth-");
  const real = join(base, "real/h");
  const link = join(base, "links/deeper/h");
  mkdirSync(real, { recursive: true });
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(real, link, "dir");
  const shared = join(base, "real/shared");
  skill(shared);
  const scope = ["--scope", "user", "--home", link];
  const state = join(real, ".atlas");
  const installed = join(real, ".agents/skills/review-check");
  profile(link, ["codex"]);
  expect(runner(shared)("skill", "add", "./review-check", ...scope, "--host", "codex").code).toBe(0);
  // Earlier versions stored routes that leave the home relative to its resolved path.
  recordSkill(state, installed, "review-check", { request: "./../shared/review-check" }, "path:../shared/review-check");
  const synced = runner(base)("sync", ...scope);
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  const again = runner(shared)("skill", "add", "./review-check", ...scope, "--host", "codex");
  expect(again.stderr).toBe("");
  expect(again.stdout).toContain("current:");

  const project = join(base, "real/project");
  mkdirSync(join(project, "catalog/local/skills"), { recursive: true });
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ schema: 1, packs: {}, sources: { team: "catalog" } }));
  writeFileSync(join(project, "catalog/local/1.0.0.json"), JSON.stringify({
    schema: 1, name: "local", version: "1.0.0", resources: [{ kind: "skill", path: "skills/local-review" }],
  }));
  mkdirSync(join(project, "catalog/local/skills/local-review"));
  writeFileSync(join(project, "catalog/local/skills/local-review/SKILL.md"), "---\nname: local-review\ndescription: Catalog fixture.\n---\n\nBody.\n");
  expect(runner(project)("skill", "add", "team/local@1.0.0", ...scope, "--host", "codex").code).toBe(0);
  recordSkill(state, join(real, ".agents/skills/local-review"), "local-review",
    { request: "team/local@1.0.0", from: "../project" }, "catalog:../project/catalog:local/skills/local-review");
  const catalog = runner(base)("sync", ...scope);
  expect(catalog.stderr).toBe("");
  expect(catalog.code).toBe(0);
});

test("a local skill added under one spelling of the home syncs under another", () => {
  const base = directory("atlas-spelling-");
  const real = join(base, "homes/actual/me");
  const link = join(base, "links/me");
  mkdirSync(real, { recursive: true });
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(real, link, "dir");
  const sibling = join(base, "homes/actual/sibling");
  skill(sibling);
  profile(link, ["codex"]);
  expect(runner(sibling)("skill", "add", "./review-check", "--scope", "user", "--home", link, "--host", "codex").code).toBe(0);
  for (const home of [real, link]) {
    rmSync(join(real, ".atlas/skill-cache"), { recursive: true, force: true });
    const synced = runner(base)("sync", "--scope", "user", "--home", home);
    expect(synced.stderr).toBe("");
    expect(synced.code).toBe(0);
  }
  // The route leaves the home, so it is stored from the home's resolved path.
  expect(json(join(real, ".atlas/atlas.skills.json")).skills["review-check"].request).toBe("./../sibling/review-check");
});

test("re-adding a pack descriptor through another spelling keeps one source", () => {
  const { link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  const pack = join(cwd, "catalog/review");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "rules.md"), "# Review rules\n");
  writeFileSync(join(pack, "1.0.0.json"), JSON.stringify({
    schema: 1, name: "review", version: "1.0.0", resources: [{ kind: "instructions", path: "rules.md" }],
  }));
  const alias = join(directory("atlas-alias-"), "checkout");
  symlinkSync(cwd, alias, "dir");
  profile(link, ["codex"]);
  const scope = ["--scope", "user", "--home", link];
  const run = runner(cwd);
  for (const descriptor of ["./catalog/review/1.0.0.json", "./catalog/review/1.0.0.json", join(alias, "catalog/review/1.0.0.json")]) {
    const added = run("add", descriptor, ...scope);
    expect(added.stderr).toBe("");
    expect(added.code).toBe(0);
  }
  const manifest = json(join(link, ".atlas/atlas.json"));
  expect(Object.keys(manifest.sources)).toHaveLength(1);
  expect(Object.keys(manifest.packs)).toHaveLength(1);
  expect(readFileSync(join(link, ".codex/AGENTS.md"), "utf8").split("# Review rules").length).toBe(2);
});

test("a host home spelled through the real path of a linked home is used", () => {
  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  skill(cwd);
  const codex = join(real, "dotfiles/codex");
  mkdirSync(codex, { recursive: true });
  const run = runner(cwd, { CODEX_HOME: codex });
  const scope = ["--scope", "user", "--home", link];
  const added = run("skill", "add", "./review-check", ...scope);
  expect(added.stderr).toBe("");
  expect(added.stdout).toContain("install:");
  profile(link, ["codex"]);
  expect(run("sync", ...scope).code).toBe(0);
  expect(readFileSync(join(codex, "AGENTS.md"), "utf8")).toContain("<!-- atlas:begin");
  expect(existsSync(join(real, ".codex/AGENTS.md"))).toBe(false);
});

test.skipIf(root)("a host home under a folder Atlas may not search is ignored", () => {
  const home = directory("atlas-plain-home-");
  const cwd = directory("atlas-cwd-");
  const locked = directory("atlas-locked-");
  mkdirSync(join(locked, "copilot"));
  profile(home, ["codex"]);
  chmodSync(locked, 0);
  try {
    const run = runner(cwd, { COPILOT_HOME: join(locked, "copilot"), CODEX_HOME: join(locked, "codex") });
    for (const args of [["sync", "--dry-run"], ["sync"], ["doctor"]]) {
      const result = run(...args, "--scope", "user", "--home", home);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      expect(result.stdout).not.toContain("COPILOT_HOME");
      expect(result.stdout).toContain(`Ignored CODEX_HOME ${join(locked, "codex")} because it cannot be resolved and is outside the selected home.`);
    }
    expect(readFileSync(join(home, ".codex/AGENTS.md"), "utf8")).toContain("<!-- atlas:begin");
  } finally {
    chmodSync(locked, 0o755);
  }
});

test.skipIf(root)("a foreign legacy skill route under a folder Atlas may not search is skipped", () => {
  const home = directory("atlas-plain-home-");
  const cwd = directory("atlas-cwd-");
  const locked = directory("atlas-locked-");
  skill(cwd);
  const run = runner(cwd);
  const scope = ["--scope", "user", "--home", home];
  expect(run("skill", "add", "./review-check", ...scope, "--host", "codex").code).toBe(0);
  const lockPath = join(home, ".atlas/atlas.skills.lock.json");
  const lock = json(lockPath);
  const old = join(locked, "old-home/.agents/skills/review-check");
  lock.skills["review-check"].paths = [{ requested: old, destination: old }];
  writeFileSync(lockPath, JSON.stringify(lock));
  rmSync(join(home, ".atlas/skill-installs.json"));
  chmodSync(locked, 0);
  try {
    for (const args of [["sync", "--dry-run"], ["sync"]]) {
      const result = run(...args, ...scope);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("Skipped legacy skill paths outside this home.");
    }
  } finally {
    chmodSync(locked, 0o755);
  }
});

test("the same skill folder reached through a linked parent and its real path is one source", () => {
  const project = directory("atlas-project-");
  skill(join(project, "real-shared"));
  symlinkSync("real-shared", join(project, "shared"), "dir");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  expect(run("skill", "add", "./shared/review-check", "--host", "codex").code).toBe(0);
  const again = run("skill", "add", "./real-shared/review-check", "--host", "codex");
  expect(again.stderr).toBe("");
  expect(again.stdout).toContain("current:");
  expect(json(join(project, "atlas.skills.lock.json")).skills["review-check"].source).toBe("path:shared/review-check");
  expect(json(join(project, "atlas.skills.json")).skills["review-check"].request).toBe("./shared/review-check");

  const { real, link } = linkedHome();
  skill(join(real, "work/real-shared"));
  symlinkSync("real-shared", join(real, "work/shared"), "dir");
  const user = runner(join(real, "work"));
  const scope = ["--scope", "user", "--home", link, "--host", "codex"];
  expect(user("skill", "add", "./shared/review-check", ...scope).code).toBe(0);
  const respelled = runner(real)("skill", "add", join(link, "work/real-shared/review-check"), ...scope);
  expect(respelled.stderr).toBe("");
  expect(respelled.stdout).toContain("current:");
  expect(json(join(real, ".atlas/atlas.skills.lock.json")).skills["review-check"].source).toBe("path:work/shared/review-check");
});

test("ignored host home warnings name only selected or detected hosts, with or without a profile", () => {
  const home = directory("atlas-plain-home-");
  const cwd = directory("atlas-cwd-");
  const outside = directory("atlas-outside-");
  symlinkSync(join(outside, "missing"), join(outside, "dangling"));
  const dangling = join(outside, "dangling");
  const run = runner(cwd, { CODEX_HOME: dangling, COPILOT_HOME: dangling });
  const scope = ["--scope", "user", "--home", home];
  mkdirSync(join(home, ".codex"));
  const doctor = run("doctor", ...scope, "--json");
  expect(doctor.code).toBe(0);
  const messages = JSON.parse(doctor.stdout).map((item: { message: string }) => item.message).join("\n");
  expect(messages).toContain("Ignored CODEX_HOME");
  expect(messages).not.toContain("COPILOT_HOME");
  const preview = run("sync", ...scope, "--dry-run");
  expect(preview.stdout).toContain("Ignored CODEX_HOME");
  expect(preview.stdout).not.toContain("COPILOT_HOME");

  profile(home, ["codex"]);
  const synced = run("sync", ...scope);
  expect(synced.code).toBe(0);
  expect(synced.stdout).toContain("Ignored CODEX_HOME");
  expect(synced.stdout).not.toContain("COPILOT_HOME");
});

// A home behind a link, either on the home itself or on a parent folder.
function homeLayouts() {
  const own = directory("atlas-own-link-");
  mkdirSync(join(own, "real/h"), { recursive: true });
  mkdirSync(join(own, "links"));
  symlinkSync(join(own, "real/h"), join(own, "links/h"), "dir");
  const parent = directory("atlas-parent-link-");
  mkdirSync(join(parent, "real/h"), { recursive: true });
  symlinkSync(join(parent, "real"), join(parent, "links"), "dir");
  return [
    { base: own, link: join(own, "links/h"), real: join(own, "real/h") },
    { base: parent, link: join(parent, "links/h"), real: join(parent, "real/h") },
  ];
}

function catalogPack(catalog: string, pack: string, version: string, resources: object[]) {
  mkdirSync(join(catalog, pack), { recursive: true });
  writeFileSync(join(catalog, pack, `${version}.json`), JSON.stringify({ schema: 1, name: pack, version, resources }));
}

test("skill sources an earlier version recorded through the home link read back without the cache", () => {
  for (const { base, link, real } of homeLayouts()) {
    const scope = ["--scope", "user", "--home", link];
    const state = join(real, ".atlas");
    profile(link, ["codex"]);
    const folder = join(link, "work/abs");
    skill(folder);
    const run = runner(base);
    expect(run("skill", "add", join(folder, "review-check"), ...scope, "--host", "codex").code).toBe(0);
    // Earlier versions related the path as given to the home's resolved path.
    const route = relative(real, join(folder, "review-check"));
    expect(route.startsWith("../")).toBe(true);
    recordSkill(state, join(real, ".agents/skills/review-check"), "review-check", { request: `./${route}` }, `path:${route}`);
    const synced = run("sync", ...scope);
    expect(synced.stderr).toBe("");
    expect(synced.code).toBe(0);
    expect(json(join(state, "atlas.skills.lock.json")).skills["review-check"].source).toBe(`path:${route}`);
    const again = run("skill", "add", join(folder, "review-check"), ...scope, "--host", "codex");
    expect(again.stderr).toBe("");
    expect(again.stdout).toContain("current:");

    const catalog = join(link, "catalog");
    catalogPack(catalog, "local", "1.0.0", [{ kind: "skill", path: "skills/local-review" }]);
    mkdirSync(join(catalog, "local/skills/local-review"), { recursive: true });
    writeFileSync(join(catalog, "local/skills/local-review/SKILL.md"), "---\nname: local-review\ndescription: Catalog fixture.\n---\n\nBody.\n");
    const manifest = json(join(state, "atlas.json"));
    writeFileSync(join(state, "atlas.json"), JSON.stringify({ ...manifest, sources: { team: catalog } }));
    expect(run("skill", "add", "team/local@1.0.0", ...scope, "--host", "codex").code).toBe(0);
    const source = `catalog:${relative(real, catalog)}:local/skills/local-review`;
    recordSkill(state, join(real, ".agents/skills/local-review"), "local-review", { request: "team/local@1.0.0" }, source);
    const fromCatalog = run("sync", ...scope);
    expect(fromCatalog.stderr).toBe("");
    expect(fromCatalog.code).toBe(0);
    expect(json(join(state, "atlas.skills.lock.json")).skills["local-review"].source).toBe(source);
  }
});

// A home behind a link at a different depth than its real folder.
function deepHome(prefix: string) {
  const base = directory(prefix);
  const real = join(base, "real/h");
  const link = join(base, "links/deeper/h");
  mkdirSync(real, { recursive: true });
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(real, link, "dir");
  return { base, real, link };
}

function habits(catalog: string, text: string) {
  mkdirSync(join(catalog, "habits"), { recursive: true });
  writeFileSync(join(catalog, "habits/1.0.0.md"), text);
}

test("a guidance source an earlier version stored from the linked home stops with a repair command that works", () => {
  const { base, real, link } = deepHome("atlas-written-reading-");
  const catalog = join(base, "links/catalog");
  habits(catalog, "# Linked catalog habits\n");
  profile(link, ["codex"]);
  const manifestPath = join(real, ".atlas/atlas.json");
  // Earlier versions stored the route relative to the written home and read it from there.
  expect(relative(link, catalog)).toBe("../../catalog");
  writeFileSync(manifestPath, JSON.stringify({ ...json(manifestPath), sources: { personal: "../../catalog" },
    packs: { "personal/habits": { version: "1.0.0", sha256: createHash("sha256").update("# Linked catalog habits").digest("hex") } } }));
  const before = readFileSync(manifestPath, "utf8");
  const run = runner(base);
  const scope = ["--scope", "user", "--home", link];
  let command: string[] = [];
  for (const args of [["sync"], ["sync", "--dry-run"], ["add", "personal/habits"], ["update"], ["doctor"]]) {
    const result = run(...args, ...scope);
    expect(result.code).toBe(1);
    const output = result.stderr + result.stdout;
    expect(output).toContain(`An older Atlas stored sources.personal ("../../catalog") relative to the linked home ${link}`);
    command = /Run atlas (source add .+?) to store it/.exec(output)![1]!.split(" ");
    expect(readFileSync(manifestPath, "utf8")).toBe(before);
  }
  expect(command).toEqual(["source", "add", "personal", catalog, "--scope", "user", "--home", link]);
  const repaired = run(...command);
  expect(repaired.stderr).toBe("");
  expect(repaired.code).toBe(0);
  expect(json(manifestPath).sources).toEqual({ personal: relative(real, catalog) });
  expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("# Linked catalog habits");
  const synced = run("sync", ...scope);
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  expect(run("doctor", ...scope).code).toBe(0);
});

test("a guidance source route that leaves the home has one reading", () => {
  const { base, real, link } = deepHome("atlas-one-reading-");
  // "../x/catalog" reads from real/x/catalog. An older Atlas read links/deeper/x/catalog.
  const written = join(base, "links/deeper/x/catalog");
  const resolved = join(base, "real/x/catalog");
  habits(written, "# Written habits\n");
  profile(link, ["codex"]);
  const manifestPath = join(real, ".atlas/atlas.json");
  writeFileSync(manifestPath, JSON.stringify({ ...json(manifestPath), sources: { personal: "../x/catalog" } }));
  const run = runner(base);
  const scope = ["--scope", "user", "--home", link];

  // The resolved reading holds another pack, so Atlas reports the older route instead of reading the other folder.
  mkdirSync(join(resolved, "other"), { recursive: true });
  writeFileSync(join(resolved, "other/1.0.0.md"), "# Other\n");
  const unrelated = run("add", "personal/habits", ...scope);
  expect(unrelated.code).toBe(1);
  expect(unrelated.stderr).toContain("An older Atlas stored sources.personal");

  // When the resolved reading holds the pack, Atlas reads only that folder.
  habits(resolved, "# Resolved habits\n");
  expect(run("add", "personal/habits", ...scope).code).toBe(0);
  const guidance = readFileSync(join(real, ".codex/AGENTS.md"), "utf8");
  expect(guidance).toContain("# Resolved habits");
  expect(guidance).not.toContain("# Written habits");
  const update = run("update", ...scope);
  expect(update.stderr).toBe("");
  expect(update.code).toBe(0);
});

test.skipIf(root)("a permission error on the older reading does not abort a command", () => {
  const { base, real, link } = deepHome("atlas-locked-reading-");
  const locked = join(base, "links/deeper/x");
  habits(join(locked, "catalog"), "# Written habits\n");
  profile(link, ["codex"]);
  const manifestPath = join(real, ".atlas/atlas.json");
  writeFileSync(manifestPath, JSON.stringify({ ...json(manifestPath), sources: { personal: "../x/catalog" } }));
  chmodSync(locked, 0);
  try {
    const result = runner(base)("add", "personal/habits", "--scope", "user", "--home", link);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Cannot find a directory for local pack "personal/habits"');
    expect(result.stderr).not.toContain("EACCES");
  } finally {
    chmodSync(locked, 0o755);
  }
});

test("a catalog skill installs from a pack whose guidance resource is missing", () => {
  const project = directory("atlas-project-");
  catalogPack(join(project, "catalog"), "notes", "1.0.0", [
    { kind: "instructions", path: "missing.md" }, { kind: "skill", path: "skills/notes-check" },
  ]);
  mkdirSync(join(project, "catalog/notes/skills/notes-check"), { recursive: true });
  writeFileSync(join(project, "catalog/notes/skills/notes-check/SKILL.md"), "---\nname: notes-check\ndescription: Notes.\n---\n\nBody.\n");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ ...json(join(project, "atlas.json")), sources: { team: "catalog" } }));
  const added = run("skill", "add", "team/notes@1.0.0", "--host", "codex");
  expect(added.stderr).toBe("");
  expect(added.code).toBe(0);
  expect(existsSync(join(project, ".agents/skills/notes-check/SKILL.md"))).toBe(true);
});

test("a renamed catalog source records the new request", () => {
  const project = directory("atlas-project-");
  const catalog = join(project, "catalog");
  for (const version of ["1.0.0", "2.0.0"]) catalogPack(catalog, "notes", version, [{ kind: "skill", path: "skills/notes-check" }]);
  mkdirSync(join(catalog, "notes/skills/notes-check"), { recursive: true });
  const notes = (version: string) => writeFileSync(join(catalog, "notes/skills/notes-check/SKILL.md"),
    `---\nname: notes-check\ndescription: Version ${version}.\n---\n\nBody.\n`);
  notes("1.0.0");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  const manifest = json(join(project, "atlas.json"));
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ ...manifest, sources: { first: "catalog" } }));
  expect(run("skill", "add", "first/notes@1.0.0", "--host", "codex").code).toBe(0);
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ ...manifest, sources: { second: "./catalog" } }));
  notes("2.0.0");
  const updated = run("skill", "add", "second/notes@2.0.0", "--host", "codex");
  expect(updated.stderr).toBe("");
  expect(updated.stdout).toContain("update:");
  expect(json(join(project, "atlas.skills.json")).skills["notes-check"].request).toBe("second/notes@2.0.0");
  rmSync(join(project, ".atlas/skill-cache"), { recursive: true });
  const synced = run("sync");
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
});

test("a direct pack add reuses a generated source only for the same pinned content", () => {
  const project = directory("atlas-project-");
  catalogPack(join(project, "catalog"), "notes", "1.0.0", [{ kind: "instructions", path: "rules.md" }]);
  writeFileSync(join(project, "catalog/notes/rules.md"), "# Notes rules\n");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ ...json(join(project, "atlas.json")), sources: { "local-team": "catalog" } }));
  expect(run("add", "./catalog/notes/1.0.0.json").code).toBe(0);
  const packs = Object.keys(json(join(project, "atlas.json")).packs);
  expect(packs).toContainEqual(expect.stringMatching(/^local-[a-f0-9]{12}\/notes$/));
  expect(packs).not.toContain("local-team/notes");

  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  const catalog = join(cwd, "catalog");
  catalogPack(catalog, "notes", "1.0.0", [{ kind: "instructions", path: "rules-1.md" }]);
  writeFileSync(join(catalog, "notes/rules-1.md"), "# Notes one\n");
  const alias = join(directory("atlas-alias-"), "checkout");
  symlinkSync(cwd, alias, "dir");
  profile(link, ["codex"]);
  const scope = ["--scope", "user", "--home", link];
  const user = runner(cwd);
  expect(user("add", "./catalog/notes/1.0.0.json", ...scope).code).toBe(0);
  expect(user("add", join(alias, "catalog/notes/1.0.0.json"), ...scope).code).toBe(0);
  expect(Object.keys(json(join(real, ".atlas/atlas.json")).sources)).toHaveLength(1);
  // The generated source pins other content for the pack, so a new version through another spelling gets its own source.
  catalogPack(catalog, "notes", "2.0.0", [{ kind: "instructions", path: "rules-2.md" }]);
  writeFileSync(join(catalog, "notes/rules-2.md"), "# Notes two\n");
  expect(user("add", join(alias, "catalog/notes/2.0.0.json"), ...scope).code).toBe(0);
  expect(Object.keys(json(join(real, ".atlas/atlas.json")).sources)).toHaveLength(2);
});

test("an equivalent skill source keeps its recorded name and takes the new pack version", () => {
  const project = directory("atlas-project-");
  const catalog = join(project, "catalog");
  const notes = (version: string) => writeFileSync(join(catalog, "notes/skills/notes-check/SKILL.md"),
    `---\nname: notes-check\ndescription: Version ${version}.\n---\n\nBody.\n`);
  for (const version of ["1.0.0", "2.0.0"]) catalogPack(catalog, "notes", version, [{ kind: "skill", path: "skills/notes-check" }]);
  mkdirSync(join(catalog, "notes/skills/notes-check"), { recursive: true });
  notes("1.0.0");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  const manifest = json(join(project, "atlas.json"));
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ ...manifest, sources: { first: "catalog", second: "./catalog" } }));
  expect(run("skill", "add", "first/notes@1.0.0", "--host", "codex").code).toBe(0);
  notes("2.0.0");
  const updated = run("skill", "add", "second/notes@2.0.0", "--host", "codex");
  expect(updated.stderr).toBe("");
  expect(updated.stdout).toContain("update:");
  expect(json(join(project, "atlas.skills.json")).skills["notes-check"].request).toBe("first/notes@2.0.0");
  rmSync(join(project, ".atlas/skill-cache"), { recursive: true });
  const synced = run("sync");
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  expect(readFileSync(join(project, ".agents/skills/notes-check/SKILL.md"), "utf8")).toContain("Version 2.0.0");
});

test("a direct pack add keeps its generated source and never adopts a named one", () => {
  const project = directory("atlas-project-");
  catalogPack(join(project, "catalog"), "notes", "1.0.0", [{ kind: "instructions", path: "rules.md" }]);
  writeFileSync(join(project, "catalog/notes/rules.md"), "# Notes rules\n");
  const run = runner(project);
  expect(run("init").code).toBe(0);
  writeFileSync(join(project, "atlas.json"), JSON.stringify({ ...json(join(project, "atlas.json")), sources: { team: "catalog" } }));
  expect(run("add", "./catalog/notes/1.0.0.json").code).toBe(0);
  const packs = Object.keys(json(join(project, "atlas.json")).packs);
  expect(packs).toContainEqual(expect.stringMatching(/^local-[a-f0-9]{12}\/notes$/));
  expect(packs).not.toContain("team/notes");

  const { real, link } = linkedHome();
  const cwd = directory("atlas-cwd-");
  catalogPack(join(cwd, "catalog"), "notes", "1.0.0", [{ kind: "instructions", path: "rules.md" }]);
  writeFileSync(join(cwd, "catalog/notes/rules.md"), "# Notes rules\n");
  const alias = join(directory("atlas-alias-"), "checkout");
  symlinkSync(cwd, alias, "dir");
  profile(link, ["codex"]);
  const scope = ["--scope", "user", "--home", link];
  const user = runner(cwd);
  expect(user("source", "add", "team", "./catalog", ...scope).code).toBe(0);
  for (const descriptor of ["./catalog/notes/1.0.0.json", join(alias, "catalog/notes/1.0.0.json")]) {
    const added = user("add", descriptor, ...scope);
    expect(added.stderr).toBe("");
    expect(added.code).toBe(0);
  }
  const selected = Object.keys(json(join(real, ".atlas/atlas.json")).packs);
  expect(selected).toHaveLength(1);
  expect(selected[0]).toMatch(/^local-[a-f0-9]{12}\/notes$/);
  expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8").split("# Notes rules").length).toBe(2);
});
