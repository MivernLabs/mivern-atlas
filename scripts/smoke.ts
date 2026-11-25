import { strict as assert } from "node:assert";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { version } from "../package.json";

const temporary = mkdtempSync(join(tmpdir(), "atlas-binary-"));
try {
  const suffix = process.platform === "win32" ? ".exe" : "";
  const binary = join(temporary, `mivern-atlas${suffix}`);
  const project = join(temporary, "project");
  mkdirSync(project);
  copyFileSync(`dist/atlas${suffix}`, binary);

  function run(...args: string[]) {
    const result = Bun.spawnSync([binary, ...args], { cwd: project, env: { ...process.env, PATH: "" } });
    assert.equal(result.exitCode, 0, `Atlas ${args.join(" ")} failed: ${result.stderr.toString()}`);
    return result.stdout.toString();
  }

  assert.equal(run("--version").trim(), version);
  assert.match(run("add", "--help"), /atlas add <pack>/);
  run("init");
  run("add", "react");
  run("sync");
  run("update");
  assert.match(run("doctor", "--json"), /"ok": true/);
  assert.match(readFileSync(join(project, ".atlas/AGENTS.md"), "utf8"), /react@1\.0\.0/);
  console.log("Standalone Atlas smoke test passed.");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
