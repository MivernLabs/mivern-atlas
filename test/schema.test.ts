import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { parseManifest } from "../src/manifest.ts";
import { directory, removeFixtures } from "./support/homes.ts";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const root = process.getuid?.() === 0;

afterEach(removeFixtures);

// Files written by main (27b74bd) for a home given as links/deeper/h, which
// links to real/h. The commands ran from links/deeper/x:
//   atlas init; atlas source add personal ./catalog;
//   atlas add personal/habits; atlas skill add personal/notes@1.0.0 --host codex
// main read the guidance source from the written home (links/deeper/x/catalog)
// and the skill's catalog from the resolved home (real/x/catalog).
const main = {
  neither: `{
  "schema": 1,
  "packs": {},
  "sources": {
    "personal": "../x/catalog"
  }
}
`,
  guidance: `{
  "schema": 1,
  "sources": {
    "personal": "../x/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }
}
`,
  skills: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "request": "personal/notes@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true
    }
  }
}
`,
  skillLock: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "source": "catalog:../x/catalog:notes/skills/notes-check",
      "revision": "1.0.0",
      "sha256": "3084326f9ababd69958e37e13384744a68cb27773402e1bc5bb71e113e797877",
      "cache": "7faa7e504e48db33406304af2f667cca4498b33483fa58b0fb43fc28633283a1",
      "selection": "f5361e3855036da0f23e8c0f4c89a0ae1f9dc12e51136e2243db445427aaf674"
    }
  }
}
`,
  // The same commands with the link on the parent folder: links -> real, home links/h.
  parent: `{
  "schema": 1,
  "sources": {
    "personal": "../../real/x/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }
}
`,
};

function put(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
}

// The folders main used for the fixtures above.
function layout(files: { manifest: string; skills?: boolean }) {
  const base = directory("atlas-schema-");
  const real = join(base, "real/h");
  const link = join(base, "links/deeper/h");
  mkdirSync(join(real, ".codex"), { recursive: true });
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(real, link, "dir");
  const written = join(base, "links/deeper/x/catalog");
  const resolved = join(base, "real/x/catalog");
  put(join(written, "habits/1.0.0.md"), "# Written habits\n");
  put(join(resolved, "notes/1.0.0.json"), '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}');
  put(join(resolved, "notes/skills/notes-check/SKILL.md"), "---\nname: notes-check\ndescription: Notes fixture.\n---\n\nBody.\n");
  const state = join(real, ".atlas");
  put(join(state, "atlas.json"), files.manifest);
  if (files.skills) {
    put(join(state, "atlas.skills.json"), main.skills);
    put(join(state, "atlas.skills.lock.json"), main.skillLock);
  }
  return { base, real, link, written, resolved, state, manifest: join(state, "atlas.json") };
}

function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd, env: { ...process.env, PATH: "", CODEX_HOME: "", COPILOT_HOME: "", ...env },
    });
    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  };
}

test("an unknown manifest schema names the supported versions", () => {
  expect(() => parseManifest('{"schema":3,"packs":{}}', "atlas.json")).toThrow("atlas.json must have schema 1 or 2 and a packs object.");
});

test.each([
  ["only other versions", "2.0.0", "# Resolved habits two\n"],
  ["an identical copy", "1.0.0", "# Written habits\n"],
  ["different content at the same version", "1.0.0", "# Resolved habits\n"],
])("a schema 1 guidance source reads as main did when the resolved reading holds %s", (_, version, text) => {
  const { base, real, link, resolved, manifest } = layout({ manifest: main.guidance });
  put(join(resolved, `habits/${version}.md`), text);
  const run = runner(base);
  const scope = ["--scope", "user", "--home", link];
  const synced = run("sync", ...scope);
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("# Written habits");
  expect(readFileSync(manifest, "utf8")).toBe(main.guidance);
  const doctor = run("doctor", ...scope);
  expect(doctor.code).toBe(0);
  expect(readFileSync(manifest, "utf8")).toBe(main.guidance);
  const update = run("update", ...scope);
  expect(update.stderr).toBe("");
  expect(update.stdout).toContain("Selected packs are current in the configured sources.");
  expect(JSON.parse(readFileSync(manifest, "utf8")).packs["personal/habits"].version).toBe("1.0.0");
  expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("# Written habits");
  expect(run("doctor", ...scope).code).toBe(0);
});

test("a schema 2 route that leaves the home after normalizing reads from the resolved home", () => {
  const { base, real, link, resolved } = layout({ manifest: '{"schema":2,"sources":{"personal":"./../x/catalog"},"packs":{}}' });
  put(join(resolved, "habits/1.0.0.md"), "# Resolved habits\n");
  const added = runner(base)("add", "personal/habits", "--scope", "user", "--home", link);
  expect(added.stderr).toBe("");
  const guidance = readFileSync(join(real, ".codex/AGENTS.md"), "utf8");
  expect(guidance).toContain("# Resolved habits");
  expect(guidance).not.toContain("# Written habits");
});

test.skipIf(root)("a permission error affects only the folder Atlas reads", () => {
  const { base, real, link } = layout({ manifest: main.guidance });
  const run = runner(base);
  const scope = ["--scope", "user", "--home", link];
  // Schema 1 reads guidance from the written home, so the resolved reading is never probed.
  chmodSync(join(base, "real/x"), 0);
  try {
    const synced = run("sync", ...scope);
    expect(synced.stderr).toBe("");
    expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("# Written habits");
  } finally {
    chmodSync(join(base, "real/x"), 0o755);
  }
  chmodSync(join(base, "links/deeper/x"), 0);
  try {
    const refused = run("sync", ...scope);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("EACCES");
  } finally {
    chmodSync(join(base, "links/deeper/x"), 0o755);
  }
});

const upgraded = (route: string, packs: string) => `{
  "schema": 2,
  "sources": {
    "personal": "${route}"
  },
  "packs": ${packs}
}
`;
const habitsPin = `{
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }`;

test.each([
  ["no pin or skill", main.neither, false, upgraded("../../links/deeper/x/catalog", "{}")],
  ["only guidance pins", main.guidance, false, upgraded("../../links/deeper/x/catalog", habitsPin)],
  ["only skills", main.neither, true, upgraded("../x/catalog", "{}")],
] as const)("writing a schema 1 manifest whose source has %s upgrades it to schema 2", (_, manifestText, skills, expected) => {
  const { base, real, link, state, manifest } = layout({ manifest: manifestText, skills });
  const run = runner(base);
  const scope = ["--scope", "user", "--home", link];
  const update = run("update", ...scope);
  expect(update.stderr).toBe("");
  expect(update.code).toBe(0);
  expect(readFileSync(manifest, "utf8")).toBe(expected);
  rmSync(join(state, "skill-cache"), { recursive: true, force: true });
  const synced = run("sync", ...scope);
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  if (manifestText === main.guidance) expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("# Written habits");
  if (skills) expect(readFileSync(join(real, ".agents/skills/notes-check/SKILL.md"), "utf8")).toContain("Notes fixture.");
  expect(run("doctor", ...scope).code).toBe(0);
});

test("writing a schema 1 manifest whose source names one place in both readings keeps the route", () => {
  const base = directory("atlas-schema-parent-");
  mkdirSync(join(base, "real/h/.codex"), { recursive: true });
  symlinkSync(join(base, "real"), join(base, "links"), "dir");
  put(join(base, "real/x/catalog/habits/1.0.0.md"), "# Written habits\n");
  const manifest = join(base, "real/h/.atlas/atlas.json");
  put(manifest, main.parent);
  const update = runner(base)("update", "--scope", "user", "--home", join(base, "links/h"));
  expect(update.stderr).toBe("");
  expect(readFileSync(manifest, "utf8")).toBe(upgraded("../../real/x/catalog", habitsPin));
});

test("a source that guidance and skills read from different folders stops before writing", () => {
  const { base, real, link, written, resolved, state, manifest } = layout({ manifest: main.guidance, skills: true });
  const files = ["atlas.json", "atlas.skills.json", "atlas.skills.lock.json"].map((name) => [name, readFileSync(join(state, name), "utf8")]);
  const unchanged = () => {
    for (const [name, text] of files) expect(readFileSync(join(state, name!), "utf8")).toBe(text!);
  };
  // Without --home the printed commands omit it as well.
  const plain = runner(base, { HOME: link })("add", "core", "--scope", "user");
  expect(plain.code).toBe(1);
  expect(plain.stderr).toContain(`Source "personal" ("../x/catalog") names ${written} for guidance packs (personal/habits) and ${resolved} for skills (personal/notes@1.0.0).`);
  expect(plain.stderr).toContain(`atlas source add personal-skills ${resolved} --scope user, then atlas skill add personal-skills/notes@1.0.0 --scope user.`);
  unchanged();

  const run = runner(base);
  const scope = ["--scope", "user", "--home", link];
  for (const args of [["add", "core"], ["update"], ["source", "add", "other", "./other"]]) {
    const result = run(...args, ...scope);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`atlas source add personal-skills ${resolved} --scope user --home ${link}, then atlas skill add personal-skills/notes@1.0.0 --scope user --home ${link}.`);
    unchanged();
  }
  // Reading still works as main did.
  expect(run("sync", ...scope).code).toBe(0);
  expect(run("doctor", ...scope).code).toBe(0);
  unchanged();

  // The printed commands give the skills their own source.
  expect(run("source", "add", "personal-skills", resolved, ...scope).code).toBe(0);
  const added = run("skill", "add", "personal-skills/notes@1.0.0", ...scope);
  expect(added.stderr).toBe("");
  expect(added.code).toBe(0);
  expect(JSON.parse(readFileSync(manifest, "utf8")).sources).toEqual({ personal: "../../links/deeper/x/catalog", "personal-skills": "../x/catalog" });
  rmSync(join(state, "skill-cache"), { recursive: true, force: true });
  const synced = run("sync", ...scope);
  expect(synced.stderr).toBe("");
  expect(synced.code).toBe(0);
  expect(readFileSync(join(real, ".codex/AGENTS.md"), "utf8")).toContain("# Written habits");
  expect(readFileSync(join(real, ".agents/skills/notes-check/SKILL.md"), "utf8")).toContain("Notes fixture.");
  expect(run("doctor", ...scope).code).toBe(0);
});

test("a direct pack add checks pins in every scope before reusing a generated source", () => {
  const project = directory("atlas-project-");
  const pack = join(project, "catalog/notes");
  put(join(pack, "1.0.0.json"), JSON.stringify({ schema: 1, name: "notes", version: "1.0.0", resources: [{ kind: "instructions", path: "one.md" }] }));
  put(join(pack, "one.md"), "# Notes one\n");
  put(join(pack, "2.0.0.json"), JSON.stringify({ schema: 1, name: "notes", version: "2.0.0", resources: [{ kind: "instructions", path: "two.md" }] }));
  put(join(pack, "two.md"), "# Notes two\n");
  symlinkSync("catalog", join(project, "alternate"), "dir");
  mkdirSync(join(project, "feature"));
  const run = runner(project);
  expect(run("init").code).toBe(0);
  expect(run("add", "./catalog/notes/1.0.0.json").code).toBe(0);
  const scoped = run("add", "./alternate/notes/2.0.0.json", "--path", "feature");
  expect(scoped.stderr).toBe("");
  const manifest = JSON.parse(readFileSync(join(project, "atlas.json"), "utf8"));
  expect(Object.keys(manifest.sources)).toHaveLength(2);
  const [rootPack] = Object.keys(manifest.packs).filter((name) => name.endsWith("/notes"));
  const [featurePack] = Object.keys(manifest.scopes.feature.packs);
  expect(featurePack).not.toBe(rootPack);
  expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toContain("# Notes one");
  expect(readFileSync(join(project, "feature/AGENTS.md"), "utf8")).toContain("# Notes two");
});

test("an instruction file linked to itself stops sync as on main", () => {
  const home = directory("atlas-home-");
  const cwd = directory("atlas-cwd-");
  put(join(home, ".atlas/atlas.json"), '{"schema":1,"packs":{},"hosts":["codex"]}');
  mkdirSync(join(home, ".codex"));
  symlinkSync("AGENTS.override.md", join(home, ".codex/AGENTS.override.md"));
  const synced = runner(cwd)("sync", "--scope", "user", "--home", home);
  expect(synced.code).toBe(1);
  expect(synced.stderr).toContain("ELOOP");
});
