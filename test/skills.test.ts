import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures: string[] = [];
const instructions = "---\nname: review-check\ndescription: Review a bounded change.\n---\n\nReview the diff.\n";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "atlas-skill-test-"));
  fixtures.push(root);
  return root;
}

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function localSkill(root: string) {
  const directory = join(root, "review-check");
  mkdirSync(directory);
  writeFileSync(join(directory, "SKILL.md"), instructions);
  return directory;
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("copies an entire skill without running scripts and leaves an unselected scope untouched", () => {
  const cwd = fixture();
  const home = fixture();
  const source = localSkill(cwd);
  mkdirSync(join(source, "assets"));
  mkdirSync(join(source, "scripts"));
  const data = Buffer.from([0, 255, 127]);
  writeFileSync(join(source, "assets", "icon.bin"), data);
  const script = join(source, "scripts", "verify");
  writeFileSync(script, "#!/bin/sh\ntouch should-not-run\n");
  chmodSync(script, 0o755);
  const options = ["skill", "add", "./review-check", "--scope", "user", "--home", home, "--host", "codex", "--host", "claude"];
  expect(run(cwd, ...options, "--dry-run").stdout).toContain("install:");
  expect(existsSync(join(home, ".agents"))).toBe(false);
  expect(run(cwd, ...options).code).toBe(0);
  expect(existsSync(join(cwd, ".agents"))).toBe(false);
  expect(existsSync(join(cwd, "should-not-run"))).toBe(false);
  for (const host of [".agents", ".claude"]) {
    const installed = join(home, host, "skills", "review-check");
    expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toBe(instructions);
    expect(readFileSync(join(installed, "assets", "icon.bin"))).toEqual(data);
    if (process.platform !== "win32") expect(statSync(join(installed, "scripts", "verify")).mode & 0o111).toBe(0o111);
  }
  expect(run(cwd, ...options).stdout).toContain("current:");
});

test("preflights both hosts and preserves unmanaged copies and local edits", () => {
  const cwd = fixture();
  const source = localSkill(cwd);
  const existing = join(cwd, ".claude", "skills", "review-check");
  mkdirSync(existing, { recursive: true });
  writeFileSync(join(existing, "SKILL.md"), "# My own work\n");
  const base = ["skill", "add", "./review-check", "--scope", "project", "--host", "codex"];
  expect(run(cwd, ...base, "--host", "claude").stderr).toContain("unmanaged skill");
  expect(existsSync(join(cwd, ".agents"))).toBe(false);
  expect(readFileSync(join(existing, "SKILL.md"), "utf8")).toBe("# My own work\n");
  expect(run(cwd, ...base).code).toBe(0);
  const installed = join(cwd, ".agents", "skills", "review-check", "SKILL.md");
  writeFileSync(join(source, "SKILL.md"), instructions + "\nUpstream improvement.\n");
  expect(run(cwd, ...base).stdout).toContain("update:");
  expect(readFileSync(installed, "utf8")).toContain("Upstream improvement.");
  writeFileSync(installed, "# Local improvement\n");
  expect(run(cwd, ...base).stderr).toContain("local edits");
  expect(readFileSync(installed, "utf8")).toBe("# Local improvement\n");
});

test("installs a pack skill while preserving the existing guidance pin", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  expect(run(cwd, "add", "react@1.0.0").code).toBe(0);
  const lockPath = join(cwd, "atlas.lock.json");
  const lock = readFileSync(lockPath, "utf8");
  const base = ["--scope", "project", "--host", "codex"];
  expect(run(cwd, "skill", "add", "core", ...base).stderr).toContain("no skills at the selected version");
  expect(run(cwd, "skill", "add", "react", ...base).code).toBe(0);
  expect(readFileSync(lockPath, "utf8")).toBe(lock);
  expect(existsSync(join(cwd, ".agents", "skills", "remote-data-ownership", "SKILL.md"))).toBe(true);
});

test("installs each bundled worked example with its reference and source provenance", () => {
  const examples = [
    ["react", "remote-data-ownership", "pagination.md", "cancelRefetch: false"],
    ["hono-services", "hono-endpoint", "validated-endpoint.md", "satisfies ProjectResponse"],
    ["rails", "active-storage-uploads", "s3-configuration.md", "if_none_match"],
    ["react-type-based", "react-route-slice", "route-slice.md", "skipPollAttempt"],
  ] as const;
  for (const [pack, name, reference, marker] of examples) {
    const cwd = fixture();
    const result = run(cwd, "skill", "add", pack, "--scope", "project", "--host", "codex", "--host", "claude");
    expect(result.code).toBe(0);
    for (const host of [".agents", ".claude"]) {
      const installed = join(cwd, host, "skills", name);
      expect(readFileSync(join(installed, "SKILL.md"), "utf8")).toContain(`references/${reference}`);
      expect(readFileSync(join(installed, "references", reference), "utf8")).toContain(marker);
    }
    const lock = JSON.parse(readFileSync(join(cwd, "atlas.skills.lock.json"), "utf8"));
    expect(JSON.stringify(lock)).toContain(`atlas:${pack}/skills/${name}`);
  }
});

test("rejects symlinked resources and host directories", () => {
  const cwd = fixture();
  const source = localSkill(cwd);
  const outside = fixture();
  writeFileSync(join(outside, "private.txt"), "Outside the skill");
  symlinkSync(join(outside, "private.txt"), join(source, "linked.txt"), "file");
  const base = ["skill", "add", "./review-check", "--scope", "project", "--host", "codex"];
  expect(run(cwd, ...base).stderr).toContain("regular file");
  rmSync(join(source, "linked.txt"));
  symlinkSync(outside, join(cwd, ".agents"), "dir");
  expect(run(cwd, ...base).stderr).toContain("real directory");
  expect(existsSync(join(outside, "skills"))).toBe(false);
});

test("a fresh checkout previews and restores declared skills from exact versions", () => {
  const author = fixture();
  const fresh = fixture();
  expect(run(author, "init").code).toBe(0);
  expect(run(author, "skill", "add", "react@1.0.0", "--scope", "project", "--host", "codex", "--host", "claude").code).toBe(0);
  expect(run(fresh, "init").code).toBe(0);
  for (const file of ["atlas.skills.json", "atlas.skills.lock.json"]) {
    writeFileSync(join(fresh, file), readFileSync(join(author, file)));
  }
  const preview = run(fresh, "sync", "--offline", "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("install:");
  expect(existsSync(join(fresh, ".agents"))).toBe(false);
  expect(existsSync(join(fresh, ".atlas", "skill-cache"))).toBe(false);
  expect(run(fresh, "sync", "--offline").code).toBe(0);
  const folder = join(fresh, ".claude", "skills", "remote-data-ownership");
  expect(readFileSync(join(folder, "SKILL.md"))).toEqual(
    readFileSync(join(author, ".claude", "skills", "remote-data-ownership", "SKILL.md")),
  );
  rmSync(join(fresh, ".agents"), { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), "# My edits");
  expect(run(fresh, "sync").stderr).toContain("local edits");
  expect(existsSync(join(fresh, ".agents"))).toBe(false);
});

test("user selections sync from another project without modifying its files", () => {
  const author = fixture();
  const other = fixture();
  const home = fixture();
  const source = localSkill(author);
  const scope = ["--scope", "user", "--home", home];
  expect(run(author, "skill", "add", "./review-check", ...scope, "--host", "claude").code).toBe(0);
  expect(existsSync(join(author, "atlas.skills.json"))).toBe(false);
  expect(existsSync(join(home, ".atlas", "atlas.skills.lock.json"))).toBe(true);
  rmSync(source, { recursive: true });
  rmSync(join(home, ".claude"), { recursive: true });
  expect(run(other, "sync", ...scope, "--offline").code).toBe(0);
  expect(readFileSync(join(home, ".claude", "skills", "review-check", "SKILL.md"), "utf8")).toBe(instructions);
  expect(existsSync(join(other, ".atlas"))).toBe(false);
});
