import { join, relative, sep } from "node:path";
import { inside, physicalPath, readOptional, replaceFile, stat, UnsafeDestination, writePath } from "./files.ts";

const localProfileEntries = ["cache/", "skill-cache/", ".write-lock/", ".skill-write-lock/", ".atlas-write-*/", "skill-transactions/", "skill-installs.json"];
const profileIgnore = localProfileEntries.map((entry) => `/${entry}\n`).join("");

export function validateProfileState(root: string) {
  const directory = join(root, ".atlas");
  writePath(root, directory, true);
  for (const entry of [...stateFiles, ".gitignore", ...localProfileEntries.filter((name) => !name.includes("*"))]) {
    const path = join(directory, entry.replace(/\/$/, ""));
    // State is addressed by its own name. Following a leaf link could overwrite
    // a rule, another state file, or a host destination outside Atlas state.
    if (stat(path)?.isSymbolicLink()) {
      throw new UnsafeDestination(`Atlas state ${path} uses a symlink. Replace it with its own file or directory before running Atlas.`);
    }
    writePath(root, path, true);
  }
}

export function planProfileIgnore(root: string) {
  const path = writePath(root, join(root, ".atlas/.gitignore"), true);
  const current = readOptional(path);
  const value = current ?? "";
  if (value.endsWith(profileIgnore) && (value.length === profileIgnore.length || value.at(-profileIgnore.length - 1) === "\n")) return;
  const next = value + (value && !value.endsWith("\n") ? "\n" : "") + profileIgnore;
  return () => {
    validateProfileState(root);
    replaceFile(path, next, () => {
      if (writePath(root, join(root, ".atlas/.gitignore"), true) !== path || readOptional(path) !== current) {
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
