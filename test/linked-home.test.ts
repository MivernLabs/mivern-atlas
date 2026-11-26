import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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
