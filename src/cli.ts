import { parseArgs } from "node:util";
import { Project } from "./project.ts";
import { installSkill } from "./skills.ts";
import { isHostId, listHosts, userHome } from "./host-targets.ts";
import { blockingMessage, blockingMigration, shellWord } from "./migration.ts";
import { tryPhysicalPath } from "./paths.ts";
import { version } from "../package.json";

const profileOptions = "[--scope <project|user>] [--home <dir>]";

const commands = [
  { name: "init", usage: `init ${profileOptions}`, description: "Set up project or personal guidance" },
  { name: "add", usage: `add <pack> [--path <scope>] ${profileOptions}`, description: "Select a bundled or sourced pack, optionally at @version, or a local descriptor" },
  { name: "remove", usage: `remove <pack> [--path <scope>] ${profileOptions}`, description: "Remove a pack selection and sync guidance" },
  { name: "scope", usage: "scope list | scope remove <path>", description: "List scoped packs and rules or remove a scope and its managed guidance" },
  { name: "source", usage: `source add <alias> <path-or-repo> [--ref <revision>] [--path <dir>] ${profileOptions}`, description: "Register a local catalog or a GitHub catalog pinned to a commit" },
  { name: "sync", usage: `sync ${profileOptions} [--offline] [--dry-run]`, description: "Restore root and scoped guidance and skills from pinned content" },
  { name: "update", usage: `update ${profileOptions}`, description: "Advance root and scoped pins to the latest available pack versions" },
  { name: "migrate", usage: `migrate ${profileOptions} [--restore]`, description: "Upgrade atlas.json to schema 2 and give skills their own source where needed" },
  { name: "doctor", usage: `doctor ${profileOptions} [--json]`, description: "Check pins, guidance and size budgets across scopes, and skill duplicates" },
  { name: "hosts", usage: `hosts ${profileOptions} [--json]`, description: "List host detection, instruction paths and skill destinations" },
  { name: "skill", usage: `skill add <source> ${profileOptions} [--host <id|all>] [--dry-run]`, description: "Install a skill from a pack, local directory or GitHub" },
] as const;

function printHelp(command?: (typeof commands)[number]) {
  console.log(`Mivern Atlas ${version} — versioned agent guidance\n`);
  if (command) {
    console.log(`Usage: atlas ${command.usage}\n\n${command.description}`);
    if (command.name === "add") console.log("\nExamples:\n  atlas add react@1.0.0\n  atlas add rails --path control-plane\n  atlas add team/review\n  atlas add ./packs/react/1.0.0.json");
    if (command.name === "scope") console.log("\nScope paths are relative to the project root. Author rules in .atlas/scopes/<path>/*.md. Sync and update include all scopes. Removal preserves authored guidance and rule files.");
    if (command.name === "migrate") console.log("\nAtlas asks for migrate when a schema 1 source names one folder for guidance and another for skills. Migrate copies the files it changes into .atlas/migration-backup and removes the copies when it finishes. If it is interrupted, other commands stop until you run atlas migrate --restore, which removes the write locks migrate left and puts back the files that still hold what migrate wrote. Run atlas sync after migrating.");
    if (command.name === "skill") console.log("\nOptions: repeat --host to select hosts. Project scope defaults to all hosts. User scope defaults to detected hosts. Run atlas hosts for supported IDs. Use --name for a pack with multiple skills, --ref and --path for a GitHub repository, or --home to override the user home directory.\nExample: atlas skill add react@1.0.0 --scope project --host codex --host claude");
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
        "dry-run": { type: "boolean" }, name: { type: "string" }, home: { type: "string" }, restore: { type: "boolean" },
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
  if (values.json && command?.name !== "doctor" && command?.name !== "hosts") {
    return usageError("--json is supported by atlas doctor and atlas hosts.", command);
  }
  if (values.offline && command?.name !== "sync") return usageError("--offline is supported by atlas sync.", command);
  if (values.ref !== undefined && command?.name !== "source" && command?.name !== "skill") {
    return usageError("--ref is supported by atlas source add and atlas skill add.", command);
  }
  if (values.path !== undefined && command?.name !== "source" && command?.name !== "skill" && command?.name !== "add" && command?.name !== "remove") {
    return usageError("--path is supported by atlas add, atlas remove, atlas source add and atlas skill add.", command);
  }
  if ((values.host !== undefined || values.name !== undefined) && command?.name !== "skill") {
    return usageError("--host and --name are supported by atlas skill add.", command);
  }
  if (values["dry-run"] && command?.name !== "skill" && command?.name !== "sync") {
    return usageError("--dry-run is supported by atlas sync and atlas skill add.", command);
  }
  if (command?.name === "scope" && (values.scope !== undefined || values.home !== undefined)) {
    return usageError("Per-path scopes apply only to the current project.", command);
  }
  if ((values.scope !== undefined || values.home !== undefined) && !command) {
    return usageError("--scope and --home apply to project and user profile commands.", command);
  }
  if (values.help || !command) {
    printHelp(command);
    return;
  }
  const expectedArgs = command.name === "source" ? 4 : command.name === "skill" ? 3 : (command.name === "add" || command.name === "remove") ? 2 : 1;
  const validScopeArgs = (pack === "list" && positionals.length === 2) || (pack === "remove" && positionals.length === 3);
  if (command.name === "scope" ? !validScopeArgs : positionals.length !== expectedArgs) {
    usageError(`Usage: atlas ${command.usage}.`, command);
    return;
  }
  const scope = values.scope ?? "project";
  if (scope !== "project" && scope !== "user") return usageError("Pass --scope project or --scope user.", command);
  if (scope === "user" && (command.name === "add" || command.name === "remove") && values.path !== undefined) {
    return usageError("--path is only supported for project pack selections.", command);
  }
  if (values.home !== undefined && scope !== "user" && command.name !== "hosts") {
    return usageError("--home requires --scope user except when listing hosts.", command);
  }
  if (values.restore && command.name !== "migrate") return usageError("--restore is supported by atlas migrate.", command);
  // An interrupted atlas migrate leaves a backup. Stop before reading any state
  // until the user restores it. doctor reports it as a failed check instead.
  if (command.name !== "hosts" && command.name !== "doctor" && !(command.name === "migrate" && values.restore)) {
    const root = scope === "user" ? userHome(values.home) : process.cwd();
    const blocking = blockingMigration(tryPhysicalPath(root) ?? root);
    if (blocking !== undefined) {
      const flags = [...(values.scope === undefined ? [] : ["--scope", values.scope]), ...(values.home === undefined ? [] : ["--home", values.home])];
      console.error(`atlas ${version}: ${blockingMessage(blocking, flags.map((flag) => ` ${shellWord(flag)}`).join(""))}`);
      process.exitCode = 1;
      return;
    }
  }
  const project = new Project(process.cwd(), scope, values.home);
  switch (command.name) {
    case "init":
      console.log(await project.init());
      return;
    case "add":
      if (pack === undefined) return usageError("Missing pack.", command);
      console.log(await project.add(pack, values.path));
      return;
    case "remove":
      console.log(await project.remove(pack!, values.path));
      return;
    case "scope":
      console.log(pack === "list" ? project.listScopes() : await project.removeScope(alias!));
      return;
    case "source":
      if (pack !== "add" || alias === undefined || target === undefined) return usageError("Expected source add.", command);
      console.log(await project.addSource(alias, target, values.ref, values.path));
      return;
    case "hosts": {
      const hosts = listHosts(scope, values.home);
      if (values.json) console.log(JSON.stringify(hosts, null, 2));
      else for (const host of hosts) {
        console.log(`${host.id} (${host.name}, ${host.detected ? "detected" : "not detected"})\n  Instructions: ${host.instructionFile ?? "Unavailable"}\n  Skills: ${host.skillDirectory ?? "No destination selected"}\n  ${host.notes}\n  ${host.docs.join(" ")}`);
      }
      return;
    }
    case "skill": {
      if (pack !== "add" || alias === undefined) return usageError("Expected skill add.", command);
      const requested = values.host ?? [];
      if (!requested.every((host) => host === "all" || isHostId(host))) {
        return usageError("Pass --host with a supported host ID or all. Run atlas hosts for the IDs.", command);
      }
      const hosts = requested.includes("all") ? "all" : values.host?.filter(isHostId);
      console.log(await installSkill(process.cwd(), alias, {
        scope, hosts, dryRun: values["dry-run"], name: values.name, ref: values.ref, path: values.path, home: values.home,
      }));
      return;
    }
    case "sync":
      console.log(await project.sync(values.offline, values["dry-run"]));
      return;
    case "update":
      console.log(await project.update());
      return;
    case "migrate":
      console.log(await (values.restore ? project.restoreMigration() : project.migrate()));
      return;
    case "doctor": {
      const diagnostics = await project.doctor();
      if (values.json) console.log(JSON.stringify(diagnostics, null, 2));
      else for (const item of diagnostics) console.log(`${item.level.toUpperCase()} ${item.file}: ${item.message}`);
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
