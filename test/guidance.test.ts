import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const fixtures: string[] = [];

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "atlas-guidance-"));
  fixtures.push(cwd);
  return cwd;
}

function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd, env: { ...process.env, PATH: "", CODEX_HOME: "", ...env },
    });
    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  };
}

afterEach(() => {
  for (const cwd of fixtures.splice(0)) rmSync(cwd, { recursive: true, force: true });
});

test("appends guidance and replaces only the managed bytes", () => {
  const cwd = fixture();
  const run = runner(cwd);
  const target = join(cwd, "AGENTS.md");
  const prefix = Buffer.from([0x23, 0x20, 0xff, 0x0d, 0x0a]);
  const suffix = Buffer.from("\r\n\r\n# Contribute café\r\n");
  writeFileSync(target, prefix);
  expect(run("init").code).toBe(0);
  const section = readFileSync(target).subarray(prefix.length + 2);
  expect(section.toString()).toStartWith("<!-- atlas:begin sha256=");
  expect(readFileSync(target).subarray(0, prefix.length + 2)).toEqual(Buffer.concat([prefix, Buffer.from("\r\n")]));
  writeFileSync(target, Buffer.concat([readFileSync(target).subarray(0, -1), suffix]));
  expect(run("add", "react").code).toBe(0);
  const replaced = readFileSync(target);
  expect(replaced.subarray(0, prefix.length)).toEqual(prefix);
  expect(replaced.subarray(-suffix.length)).toEqual(suffix);
  expect(replaced.toString()).toContain("<!-- pack: react@1.0.0 -->");
  expect(run("sync").stdout).toContain("up to date");
  expect(readFileSync(target)).toEqual(replaced);
});

test("refuses duplicate or unbalanced markers without altering the file", () => {
  const cwd = fixture();
  const run = runner(cwd);
  expect(run("init").code).toBe(0);
  const target = join(cwd, "AGENTS.md");
  const generated = readFileSync(target, "utf8");
  for (const malformed of [generated + generated, generated.replace("<!-- atlas:end -->", ""), "<!-- atlas:end -->\n" + generated]) {
    writeFileSync(target, malformed);
    expect(run("sync").stderr).toContain("Duplicate or unbalanced Atlas section markers");
    expect(readFileSync(target, "utf8")).toBe(malformed);
  }
});

test("renders sorted project rules before packs in manifest order without locking rules", () => {
  const cwd = fixture();
  const run = runner(cwd);
  expect(run("init").code).toBe(0);
  const rules = join(cwd, ".atlas", "rules");
  const template = readFileSync(join(rules, "project.md"), "utf8");
  for (const heading of ["# Project rules", "## Sources of truth", "## Working commands and validation", "## Authority and Git", "## Replaced pack rules"]) {
    expect(template).toContain(heading + "\n<!-- ");
  }
  writeFileSync(join(rules, "z.md"), "Last authored rule\n");
  writeFileSync(join(rules, "a.md"), "First authored rule\n");
  writeFileSync(join(cwd, "atlas.json"), JSON.stringify({ schema: 1, packs: { react: "1.0.0", core: "1.0.0" } }));
  expect(run("sync").code).toBe(0);
  const output = readFileSync(join(cwd, "AGENTS.md"), "utf8");
  expect(output.match(/<!-- (?:rules|pack): .* -->/g)).toEqual([
    "<!-- rules: .atlas/rules/a.md -->", "<!-- rules: .atlas/rules/project.md -->", "<!-- rules: .atlas/rules/z.md -->",
    "<!-- pack: react@1.0.0 -->", "<!-- pack: core@1.0.0 -->",
  ]);
  const lock = readFileSync(join(cwd, "atlas.lock.json"));
  writeFileSync(join(rules, "a.md"), "Revised authored rule\n");
  expect(run("doctor").code).toBe(1);
  expect(run("sync").code).toBe(0);
  expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toContain("Revised authored rule");
  expect(readFileSync(join(cwd, "atlas.lock.json"))).toEqual(lock);
});

test("rejects symlinked rules, symlinked rules directories and directories named as rules", () => {
  const cwd = fixture();
  const run = runner(cwd);
  expect(run("init").code).toBe(0);
  const outside = fixture();
  writeFileSync(join(outside, "outside.md"), "Outside the rules directory");
  const rules = join(cwd, ".atlas", "rules");
  const invalid = join(rules, "outside.md");
  symlinkSync(join(outside, "outside.md"), invalid, "file");
  expect(run("sync").stderr).toContain("Expected a regular file");
  rmSync(invalid);
  linkSync(join(outside, "outside.md"), invalid);
  expect(run("sync").stderr).toContain("Hard links are unsupported");
  rmSync(invalid);
  mkdirSync(invalid);
  expect(run("sync").stderr).toContain("Expected a regular file");
  rmSync(rules, { recursive: true });
  symlinkSync(outside, rules, "dir");
  expect(run("sync", "--dry-run").stderr).toContain(".atlas/rules must be a real directory");
  expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).not.toContain("Outside the rules directory");
});

test("migrates a verified legacy file and warns about its authored link", () => {
  const cwd = fixture();
  const run = runner(cwd);
  expect(run("init").code).toBe(0);
  const target = join(cwd, "AGENTS.md");
  const legacy = join(cwd, ".atlas", "AGENTS.md");
  const authored = "# Existing\n\n[Atlas](.atlas/AGENTS.md)\n";
  writeFileSync(target, authored);
  writeFileSync(legacy, "# Local edits\n");
  expect(run("sync").stderr).toContain("has local edits or is unmanaged");
  expect(readFileSync(target, "utf8")).toBe(authored);
  const body = "# Atlas guidance\n";
  const hash = createHash("sha256").update(body).digest("hex");
  writeFileSync(legacy, `<!-- atlas-generated: sha256=${hash} -->\n${body}`);
  expect(run("sync", "--dry-run").stdout).toContain("Would move guidance");
  expect(existsSync(legacy)).toBe(true);
  expect(run("sync").stdout).toContain("Guidance moved from .atlas/AGENTS.md into AGENTS.md.");
  expect(existsSync(legacy)).toBe(false);
  expect(readFileSync(target, "utf8")).toStartWith(authored + "\n<!-- atlas:begin");
  const doctor = run("doctor");
  expect(doctor.code).toBe(0);
  expect(doctor.stdout).toContain("WARN AGENTS.md: Remove the old link");
});

test("doctor requires an active Claude import and accepts a bridge in .claude", () => {
  const cwd = fixture();
  const run = runner(cwd);
  expect(run("init").code).toBe(0);
  const bridge = join(cwd, "CLAUDE.md");
  for (const text of ["Use `@AGENTS.md` in examples.\n", "```md\n@AGENTS.md\n```\n", "<!-- @AGENTS.md -->\n", "@AGENTS.md.bak\n"]) {
    writeFileSync(bridge, text);
    expect(run("doctor").stdout).toContain("FAIL CLAUDE.md:");
  }
  writeFileSync(bridge, "# Claude rules\n\nUse `examples`.\n\n@AGENTS.md\n");
  expect(run("doctor").code).toBe(0);
  rmSync(bridge);
  expect(run("doctor").stdout).toContain("FAIL CLAUDE.md:");
  mkdirSync(join(cwd, ".claude"));
  writeFileSync(join(cwd, ".claude", "CLAUDE.md"), "@../AGENTS.md\n");
  expect(run("doctor").code).toBe(0);
});

test("doctor warns at both host size budgets based on file bytes", () => {
  const cwd = fixture();
  const run = runner(cwd);
  expect(run("init").code).toBe(0);
  const target = join(cwd, "AGENTS.md");
  const generated = readFileSync(target, "utf8");
  writeFileSync(target, generated + "é".repeat(Math.ceil((24500 - Buffer.byteLength(generated)) / 2)));
  const smaller = run("doctor");
  expect(smaller.code).toBe(0);
  expect(smaller.stdout).toContain("24,000-byte");
  expect(smaller.stdout).not.toContain("32,768-byte");
  writeFileSync(target, generated + "é".repeat(17000));
  const larger = run("doctor");
  expect(larger.code).toBe(0);
  expect(larger.stdout).toContain("24,000-byte");
  expect(larger.stdout).toContain("32,768-byte");
});

test("user scope detects home directories and binaries and updates only managed guidance", () => {
  const cwd = fixture();
  const home = fixture();
  const bin = join(home, "bin");
  const run = runner(cwd, { PATH: bin, CODEX_HOME: join(cwd, ".outside-home") });
  const args = ["--scope", "user", "--home", home];
  mkdirSync(bin);
  writeFileSync(join(bin, "gemini"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(bin, "cursor"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const existing = [
    ".codex/AGENTS.md", ".claude/CLAUDE.md", ".config/opencode/AGENTS.md",
    ".gemini/AGENTS.md", ".gemini/GEMINI.md",
  ];
  mkdirSync(join(home, ".gemini", "config"), { recursive: true });
  mkdirSync(join(home, ".cline"));
  for (const file of existing) {
    mkdirSync(dirname(join(home, file)), { recursive: true });
    writeFileSync(join(home, file), "# User preferences\r\n");
  }
  expect(run("init", ...args).code).toBe(0);
  expect(existsSync(join(cwd, ".atlas"))).toBe(false);
  expect(existsSync(join(cwd, ".outside-home"))).toBe(false);
  const manifestPath = join(home, ".atlas", "atlas.json");
  expect(JSON.parse(readFileSync(manifestPath, "utf8"))).not.toHaveProperty("hosts");
  expect(run("add", "react@1.0.0", ...args).code).toBe(0);
  writeFileSync(join(home, ".atlas", "rules", "user.md"), "# Favorite tools\n");

  expect(run("sync", ...args, "--dry-run").stdout).toContain("Would sync guidance");
  expect(readFileSync(join(home, ".claude", "CLAUDE.md"), "utf8")).not.toContain("Favorite tools");
  expect(run("sync", ...args).code).toBe(0);
  expect(run("update", ...args).code).toBe(0);
  const cline = readFileSync(join(home, ".cline", "rules", "atlas.md"), "utf8");
  expect(cline).toStartWith("<!-- atlas:begin");
  expect(cline).toContain("# Favorite tools");
  for (const file of existing) {
    const body = readFileSync(join(home, file), "utf8");
    expect(body).toStartWith("# User preferences\r\n\r\n");
    expect(body.match(/<!-- atlas:begin/g)).toHaveLength(1);
    if (file === ".gemini/GEMINI.md") {
      expect(body).toMatch(/-->\n@AGENTS\.md\n<!-- atlas:end -->\n$/);
    } else {
      expect(body).toContain("<!-- pack: react@1.0.0 -->");
      expect(body).toContain("# Favorite tools");
    }
  }
  const doctor = run("doctor", ...args);
  expect(doctor.code).toBe(0);
  expect(doctor.stdout).toContain("WARN cursor: Cursor is unsupported for user guidance.");
  expect(doctor.stdout).toContain("OK ~/.cline/rules/atlas.md");
  expect(existsSync(join(home, ".atlas", "atlas.lock.json"))).toBe(true);
});

test("explicit user hosts can select Gemini alone and skip detected hosts", () => {
  const cwd = fixture();
  const home = fixture();
  const run = runner(cwd);
  const args = ["--scope", "user", "--home", home];
  mkdirSync(join(home, ".atlas"));
  mkdirSync(join(home, ".claude"));
  const manifest = join(home, ".atlas", "atlas.json");
  writeFileSync(manifest, JSON.stringify({ schema: 1, hosts: ["gemini", "muse"], packs: { core: "1.0.0" } }));
  expect(run("init", ...args).code).toBe(0);
  expect(existsSync(join(home, ".claude", "CLAUDE.md"))).toBe(false);
  expect(readFileSync(join(home, ".gemini", "AGENTS.md"), "utf8")).toContain("<!-- pack: core@1.0.0 -->");
  expect(readFileSync(join(home, ".gemini", "GEMINI.md"), "utf8")).toContain("@AGENTS.md");
  expect(run("doctor", ...args).stdout).toContain("WARN muse:");
  writeFileSync(manifest, JSON.stringify({ schema: 1, hosts: ["all"], packs: {} }));
  expect(run("sync", ...args).stderr).toContain("Expected hosts to be an array of Atlas host IDs");
});

test("Codex config is inserted at top level and an existing smaller value stays untouched", () => {
  const cwd = fixture();
  const home = fixture();
  const codex = join(home, "custom-codex");
  const run = runner(cwd, { CODEX_HOME: codex });
  const args = ["--scope", "user", "--home", home];
  mkdirSync(codex);
  const config = join(codex, "config.toml");
  const before = '# Settings\r\n[profiles.review]\r\nproject_doc_max_bytes = 2048\r\n';
  writeFileSync(config, before);
  expect(run("init", ...args).code).toBe(0);
  expect(existsSync(join(codex, "AGENTS.md"))).toBe(true);
  expect(readFileSync(config, "utf8")).toBe("project_doc_max_bytes = 65536\r\n" + before);
  writeFileSync(config, '"project_doc_max_bytes" = 32_768\r\n' + before);
  const preview = run("sync", ...args, "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.stdout).not.toContain("Would set");
  expect(run("sync", ...args).code).toBe(0);
  expect(readFileSync(config, "utf8")).toBe('"project_doc_max_bytes" = 32_768\r\n' + before);
  const doctor = run("doctor", ...args);
  expect(doctor.code).toBe(0);
  expect(doctor.stdout).toContain("WARN ~/custom-codex/config.toml: project_doc_max_bytes is 32768");
  writeFileSync(config, before);
  expect(run("sync", ...args, "--dry-run").stdout).toContain("Would set project_doc_max_bytes = 65536");
  expect(readFileSync(config, "utf8")).toBe(before);
});

test("user write preflights all guides and honors the scope write lock", () => {
  const cwd = fixture();
  const home = fixture();
  const run = runner(cwd);
  const args = ["--scope", "user", "--home", home];
  mkdirSync(join(home, ".codex"));
  mkdirSync(join(home, ".claude"));
  expect(run("init", ...args).code).toBe(0);
  const lock = join(home, ".atlas", ".write-lock");
  mkdirSync(lock);
  expect(run("sync", ...args).stderr).toContain("~/.atlas/.write-lock");
  rmSync(lock, { recursive: true });
  const agents = join(home, ".codex", "AGENTS.md");
  const before = readFileSync(agents);
  const claude = join(home, ".claude", "CLAUDE.md");
  writeFileSync(claude, readFileSync(claude, "utf8").replace("<!-- atlas:end -->", "Edited\n<!-- atlas:end -->"));
  expect(run("add", "react", ...args).stderr).toContain("The Atlas section in ~/.claude/CLAUDE.md was edited.");
  expect(readFileSync(agents)).toEqual(before);
  expect(readFileSync(join(home, ".atlas", "atlas.json"), "utf8")).not.toContain("react");
});
