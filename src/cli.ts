import { parseArgs } from "node:util";
import { Project } from "./project.ts";
import { installSkill, prepareSkillSync, type SkillHost } from "./skills.ts";
import { version } from "../package.json";

const commands = [
  { name: "init", usage: "init", description: "Set up Atlas in the current directory" },
  { name: "add", usage: "add <pack>", description: "Select a bundled or sourced pack, optionally at @version, or a local descriptor" },
  { name: "source", usage: "source add <alias> <path-or-repo> [--ref <revision>] [--path <dir>]", description: "Register a local catalog or a GitHub catalog pinned to a commit" },
  { name: "sync", usage: "sync [--scope <project|user>] [--offline] [--dry-run]", description: "Restore guidance and skills from pinned content" },
  { name: "update", usage: "update", description: "Advance pins to the latest available pack versions" },
  { name: "doctor", usage: "doctor [--json]", description: "Check pins, generated guidance and the root link" },
  { name: "skill", usage: "skill add <source> --scope <project|user> --host <codex|claude> [--dry-run]", description: "Install a skill from a pack, local directory or GitHub" },
] as const;

function printHelp(command?: (typeof commands)[number]) {
  console.log(`Mivern Atlas ${version} — versioned agent guidance\n`);
  if (command) {
    console.log(`Usage: atlas ${command.usage}\n\n${command.description}`);
    if (command.name === "add") console.log("\nExamples:\n  atlas add react@1.0.0\n  atlas add team/review\n  atlas add ./packs/react/1.0.0.json");
    if (command.name === "skill") console.log("\nOptions: repeat --host to install into both hosts. Use --name for a pack with multiple skills, --ref and --path for a GitHub repository, or --home to override the user home directory.\nExample: atlas skill add react@1.1.0 --scope project --host codex --host claude");
    return;
  }
  console.log("Usage: atlas <command> [options]\n");
  for (const item of commands) console.log(`  ${item.usage.padEnd(17)} ${item.description}`);
  console.log("\nOptions: -h, --help, -v, --version\nExample: atlas add react");
}

function usageError(message: string, command?: (typeof commands)[number]) {
  console.error(`atlas ${version}: ${message} Run atlas${command ? ` ${command.name}` : ""} --help for usage.`);
  process.exitCode = 2;
}

function readArguments() {
  try {
    return parseArgs({
      args: Bun.argv.slice(2),
      options: {
        help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" }, json: { type: "boolean" },
        offline: { type: "boolean" }, ref: { type: "string" }, path: { type: "string" },
        scope: { type: "string" }, host: { type: "string", multiple: true },
        "dry-run": { type: "boolean" }, name: { type: "string" }, home: { type: "string" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    usageError(error instanceof Error ? error.message : String(error));
  }
}

async function main() {
  const args = readArguments();
  if (!args) return;
  const { values, positionals } = args;
  const [name, pack, alias, target] = positionals;
  const command = commands.find((item) => item.name === name);
  if (values.version) {
    console.log(version);
    return;
  }
  if (name !== undefined && !command) {
    usageError(`Unknown command "${name}".`);
    return;
  }
  if (values.json && command?.name !== "doctor") {
    usageError("--json is supported by atlas doctor.", command);
    return;
  }
  if (values.offline && command?.name !== "sync") return usageError("--offline is supported by atlas sync.", command);
  if ((values.ref !== undefined || values.path !== undefined) && command?.name !== "source" && command?.name !== "skill") {
    return usageError("--ref and --path are supported by atlas source add and atlas skill add.", command);
  }
  if ((values.host !== undefined || values.name !== undefined) && command?.name !== "skill") {
    return usageError("--host and --name are supported by atlas skill add.", command);
  }
  if ((values.scope !== undefined || values["dry-run"] || values.home !== undefined) && command?.name !== "skill" && command?.name !== "sync") {
    return usageError("--scope, --dry-run and --home are supported by atlas sync and atlas skill add.", command);
  }
  if (values.help || !command) {
    printHelp(command);
    return;
  }
  if (positionals.length !== (command.name === "source" ? 4 : command.name === "skill" ? 3 : command.name === "add" ? 2 : 1)) {
    usageError(`Usage: atlas ${command.usage}.`, command);
    return;
  }
  const project = new Project(process.cwd());
  switch (command.name) {
    case "init":
      console.log(await project.init());
      return;
    case "add":
      if (pack === undefined) return usageError("Missing pack.", command);
      console.log(await project.add(pack));
      return;
    case "source":
      if (pack !== "add" || alias === undefined || target === undefined) return usageError("Expected source add.", command);
      console.log(await project.addSource(alias, target, values.ref, values.path));
      return;
    case "skill": {
      if (pack !== "add" || alias === undefined) return usageError("Expected skill add.", command);
      const scope = values.scope;
      if (scope !== "user" && scope !== "project") return usageError("Pass --scope project or --scope user.", command);
      if (values.home !== undefined && scope !== "user") return usageError("--home requires --scope user.", command);
      const hosts = values.host?.filter((host): host is SkillHost => host === "codex" || host === "claude") ?? [];
      if (hosts.length === 0 || hosts.length !== values.host?.length) return usageError("Pass --host codex or --host claude.", command);
      console.log(await installSkill(process.cwd(), alias, {
        scope, hosts, dryRun: values["dry-run"], name: values.name, ref: values.ref, path: values.path, home: values.home,
      }));
      return;
    }
    case "sync": {
      const scope = values.scope ?? "project";
      if (scope !== "project" && scope !== "user") return usageError("Pass --scope project or --scope user.", command);
      if (values.home !== undefined && scope !== "user") return usageError("--home requires --scope user.", command);
      const skills = await prepareSkillSync(process.cwd(), scope, values.home, values.offline);
      const guidance = scope === "project" ? await project.sync(values.offline, values["dry-run"]) : "";
      if (!values["dry-run"]) skills.apply();
      console.log([guidance, skills.summary].filter(Boolean).join("\n") || "No user skills selected.");
      return;
    }
    case "update":
      console.log(await project.update());
      return;
    case "doctor": {
      const diagnostics = await project.doctor();
      if (values.json) console.log(JSON.stringify(diagnostics, null, 2));
      else for (const item of diagnostics) console.log(`${item.ok ? "OK" : "FAIL"} ${item.file}: ${item.message}`);
      process.exitCode = diagnostics.some((item) => !item.ok) ? 1 : 0;
      return;
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(`atlas ${version}: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
