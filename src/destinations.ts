import { join, relative, sep } from "node:path";
import { inside, physicalPath, stat, UnsafeDestination, writePath } from "./files.ts";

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
