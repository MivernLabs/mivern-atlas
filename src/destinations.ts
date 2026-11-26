import { join, relative, sep } from "node:path";
import { inside, physicalPath, readBytes, replaceFile, stat, UnsafeDestination, writePath } from "./files.ts";

const machineEntries = ["cache/", "skill-cache/", ".write-lock/", ".skill-write-lock/", ".atlas-write-*/", "skill-transactions/", "skill-installs.json", "scope-installs.json"];

export function atlasDirectory(root: string) {
  const directory = join(root, ".atlas");
  const info = stat(directory);
  if (info && !info.isDirectory()) {
    const reason = info.isSymbolicLink() ? " (found a symlink)" : "";
    throw new UnsafeDestination(`Atlas state ${directory} must be a real directory${reason}.`);
  }
  return directory;
}

export function validateAtlasState(root: string, user: boolean) {
  const directory = atlasDirectory(root);
  const entries = user ? [...stateFiles, ...machineEntries] : machineEntries;
  for (const entry of [".gitignore", ...entries.filter((name) => !name.includes("*"))]) {
    const path = join(directory, entry.replace(/\/$/, ""));
    // State names cannot alias a rule, another state file, or a host destination.
    if (stat(path)?.isSymbolicLink()) {
      throw new UnsafeDestination(`Atlas state ${path} uses a symlink. Replace it with its own file or directory before running Atlas.`);
    }
    writePath(root, path, user);
  }
}

export function planStateIgnore(root: string, user: boolean) {
  const path = join(atlasDirectory(root), ".gitignore");
  const current = readBytes(path);
  const lines = new Set(current?.toString("utf8").split(/\r?\n/));
  const missing = machineEntries.map((entry) => `/${entry}`).filter((line) => !lines.has(line));
  if (missing.length === 0) return;
  const separator = current?.length && current.at(-1) !== 10 ? "\n" : "";
  const next = Buffer.concat([current ?? Buffer.alloc(0), Buffer.from(separator + missing.join("\n") + "\n")]);
  return () => {
    validateAtlasState(root, user);
    replaceFile(path, next, () => {
      validateAtlasState(root, user);
      const latest = readBytes(path);
      if (current === undefined ? latest !== undefined : !latest?.equals(current)) {
        throw new Error(`${path} changed during sync. Rerun the command.`);
      }
    });
  };
}

const stateFiles = ["atlas.json", "atlas.lock.json", "atlas.skills.json", "atlas.skills.lock.json"];
const reservedFiles = [".rules", ".cursorrules", ".clinerules", ".github/copilot-instructions.md"];

function pathKey(path: string) {
  return process.platform === "darwin" || process.platform === "win32" ? path.toLowerCase() : path;
}

function overlaps(first: string, second: string) {
  return inside(pathKey(first), pathKey(second)) || inside(pathKey(second), pathKey(first));
}

export class DestinationPlan {
  readonly #state: string[];
  readonly #paths: string[] = [];

  constructor(root: string) {
    const atlas = join(root, ".atlas");
    const configured = [atlas, ...[root, atlas].flatMap((base) => stateFiles.map((name) => join(base, name)))];
    this.#state = configured.flatMap((path) => {
      try {
        return [path, physicalPath(path)];
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ELOOP") throw error;
        return [path];
      }
    });
  }

  add(requested: string, destination: string) {
    if (this.#state.some((path) => overlaps(path, destination) || overlaps(path, requested))) {
      throw new UnsafeDestination(`Destination ${requested} -> ${destination} overlaps Atlas state. Give the host its own path.`);
    }
    if (this.#paths.some((path) => overlaps(path, destination))) {
      throw new UnsafeDestination(`Multiple planned destinations overlap at ${destination}. Give each host destination its own path.`);
    }
    this.#paths.push(destination);
  }
}

export function hostWritePath(root: string, requested: string, user: boolean, boundary = root) {
  const destination = writePath(boundary, requested, user);
  const paths = [requested, destination];
  const agents = join(root, ".agents");
  if (user && stat(agents)?.isSymbolicLink()) {
    try {
      const physical = physicalPath(agents);
      if (inside(physical, destination)) paths.push(join(agents, relative(physical, destination)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ELOOP") throw error;
    }
  }

  for (const path of paths) {
    const parts = path.toLowerCase().split(sep);
    const normalized = parts.join("/");
    const agentMarkdown = /\.md$/i.test(path) &&
      parts.some((part, index) => part === ".agents" && parts[index + 1] !== "skills");
    const reserved = reservedFiles.some((file) => normalized.includes(`/${file}/`) || normalized.endsWith(`/${file}`));
    if (agentMarkdown || reserved) {
      throw new UnsafeDestination(`Refusing reserved destination ${requested} -> ${destination}. Choose a path outside reserved host instruction locations and .agents/ outside skills/.`);
    }
  }
  return destination;
}
