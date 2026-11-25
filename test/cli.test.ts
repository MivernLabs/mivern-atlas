import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const projects: string[] = [];

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "atlas-project-"));
  projects.push(cwd);
  return cwd;
}

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

afterEach(() => {
  for (const cwd of projects.splice(0)) rmSync(cwd, { recursive: true, force: true });
});

test("initializes, adds a pack, and deterministically restores guidance from pins", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  expect(run(cwd, "add", "react").code).toBe(0);
  const manifest = JSON.parse(readFileSync(join(cwd, "atlas.json"), "utf8"));
  expect(manifest.packs).toEqual({ core: "1.0.0", react: "1.0.0" });
  const target = join(cwd, ".atlas/AGENTS.md");
  const generated = readFileSync(target, "utf8");
  expect(generated).toContain("<!-- react@1.0.0 -->");
  rmSync(target);
  expect(run(cwd, "doctor", "--json").code).toBe(1);
  expect(run(cwd, "sync").code).toBe(0);
  expect(readFileSync(target, "utf8")).toBe(generated);
  expect(run(cwd, "doctor").code).toBe(0);
  expect(run(cwd, "update").stdout).toContain("current in this Atlas build");
});

test("preserves authored instructions and detects local edits before changing pins", () => {
  const cwd = fixture();
  const authored = join(cwd, "AGENTS.md");
  const guide = join(cwd, ".atlas/AGENTS.md");
  const manifest = join(cwd, "atlas.json");
  writeFileSync(authored, "# Local policy\n");
  expect(run(cwd, "init").code).toBe(0);
  expect(readFileSync(authored, "utf8")).toBe("# Local policy\n");
  expect(run(cwd, "doctor").stdout).toContain("Add a Markdown link");
  const before = readFileSync(manifest, "utf8");
  writeFileSync(guide, readFileSync(guide, "utf8") + "\nA local change.\n");
  expect(run(cwd, "add", "react").stderr).toContain("local edits");
  expect(readFileSync(manifest, "utf8")).toBe(before);
  expect(readFileSync(guide, "utf8")).toContain("A local change.");
});

test("rejects an unavailable pin without silently downgrading it", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  const path = join(cwd, "atlas.json");
  const pinned = '{"schema":1,"packs":{"core":"9.0.0"}}';
  writeFileSync(path, pinned);
  expect(run(cwd, "sync").stderr).toContain("core@9.0.0 is unavailable");
  expect(run(cwd, "update").code).toBe(1);
  expect(readFileSync(path, "utf8")).toBe(pinned);
});

test("rejects a symlink as the Atlas directory", () => {
  const cwd = fixture();
  const destination = fixture();
  symlinkSync(destination, join(cwd, ".atlas"), "dir");
  expect(run(cwd, "init").stderr).toContain(".atlas must be a real directory.");
});

test("accepts CRLF conversion of managed guidance", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  const path = join(cwd, ".atlas/AGENTS.md");
  writeFileSync(path, readFileSync(path, "utf8").replaceAll("\n", "\r\n"));
  expect(run(cwd, "doctor").code).toBe(0);
  expect(run(cwd, "add", "react").code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("<!-- react@1.0.0 -->");
});

test("refuses an unsupported manifest field without stripping it", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  const path = join(cwd, "atlas.json");
  const manifest = '{"schema":1,"packs":{"core":"1.0.0"},"localNote":"keep"}';
  writeFileSync(path, manifest);
  const result = run(cwd, "add", "react");
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("localNote");
  expect(readFileSync(path, "utf8")).toBe(manifest);
});

test("supports contextual help and distinguishes usage errors", () => {
  const cwd = fixture();
  const help = run(cwd, "add", "--help");
  expect(help.code).toBe(0);
  expect(help.stdout).toContain("atlas add <pack>");
  const missing = run(cwd, "add");
  expect(missing.code).toBe(2);
  expect(missing.stderr).toContain("atlas add <pack>");
  expect(run(cwd, "--json").code).toBe(2);
});

test("doctor preserves structured output for broken project paths", () => {
  const cwd = fixture();
  writeFileSync(join(cwd, ".atlas"), "not a directory");
  mkdirSync(join(cwd, "AGENTS.md"));
  const result = run(cwd, "doctor", "--json");
  expect(result.code).toBe(1);
  expect(result.stderr).toBe("");
  const diagnostics = JSON.parse(result.stdout);
  expect(diagnostics.map(({ ok, file }: { ok: boolean; file: string }) => ({ ok, file }))).toEqual([
    { ok: false, file: ".atlas" },
    { ok: false, file: "AGENTS.md" },
  ]);
});

test("supports the legacy manifest and preserves pins after moving it to the root", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  const root = join(cwd, "atlas.json");
  const legacy = join(cwd, ".atlas/atlas.json");
  renameSync(root, legacy);
  expect(run(cwd, "add", "react").code).toBe(0);
  const pins = readFileSync(legacy, "utf8");
  expect(JSON.parse(pins).packs.react).toBe("1.0.0");
  expect(run(cwd, "doctor").stdout).toContain("move this file to root atlas.json");
  renameSync(legacy, root);
  expect(run(cwd, "sync").code).toBe(0);
  expect(readFileSync(root, "utf8")).toBe(pins);
  expect(readFileSync(join(cwd, ".atlas/AGENTS.md"), "utf8")).toContain("Generated from atlas.json.");
  expect(run(cwd, "doctor").code).toBe(0);
});

test("refuses to choose between root and legacy manifests", () => {
  const cwd = fixture();
  expect(run(cwd, "init").code).toBe(0);
  const root = join(cwd, "atlas.json");
  const legacy = join(cwd, ".atlas/atlas.json");
  const rootBefore = readFileSync(root, "utf8");
  const legacyBefore = '{"schema":1,"packs":{"react":"1.0.0"}}';
  writeFileSync(legacy, legacyBefore);
  expect(run(cwd, "add", "react").stderr).toContain("Both atlas.json and .atlas/atlas.json exist");
  expect(run(cwd, "doctor", "--json").code).toBe(1);
  expect(readFileSync(root, "utf8")).toBe(rootBefore);
  expect(readFileSync(legacy, "utf8")).toBe(legacyBefore);
});
