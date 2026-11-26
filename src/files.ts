import { createHash } from "node:crypto";
import { closeSync, fsyncSync, linkSync, openSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

export function fileIdentity(path: string) {
  const info = stat(path);
  return info ? createHash("sha256").update(`${info.dev}:${info.ino}:${info.birthtimeMs}`).digest("hex") : undefined;
}

export function readBytes(path: string): Buffer | undefined {
  const entry = stat(path);
  if (!entry) return undefined;
  if (!entry.isFile()) throw new Error(`Expected a regular file at ${path}.`);
  return readFileSync(path);
}

export function readOptional(path: string) {
  return readBytes(path)?.toString("utf8");
}

export function inside(root: string, path: string) {
  const route = relative(root, path);
  return !isAbsolute(route) && route !== ".." && !route.startsWith(`..${sep}`);
}

// Resolve existing ancestors even when the instruction file doesn't exist yet.
export function physicalPath(path: string): string {
  const entry = stat(path);
  if (entry) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(physicalPath(parent), relative(parent, path));
}

export class UnsafeDestination extends Error {}

export function writePath(root: string, path: string, user: boolean) {
  if (!user) {
    if (!inside(root, path)) throw new UnsafeDestination(`Project destination ${path} is outside the project.`);
    let current = root;
    for (const component of relative(root, path).split(sep)) {
      current = join(current, component);
      if (stat(current)?.isSymbolicLink()) {
        throw new UnsafeDestination(`Project destination ${path} uses symlink ${current}. Replace the link before running Atlas.`);
      }
    }
    return path;
  }

  const leaf = stat(path);
  let destination: string;
  try {
    destination = physicalPath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ELOOP") throw error;
    const link = leaf?.isSymbolicLink() ? ` -> ${resolve(dirname(path), readlinkSync(path))}` : "";
    throw new UnsafeDestination(`Cannot resolve ${path}${link}. Repair the linked destination before running Atlas.`, { cause: error });
  }
  if (!inside(physicalPath(root), destination)) {
    throw new UnsafeDestination(`Refusing to write ${path} -> ${destination} outside the home. Move the destination inside the home or replace the link.`);
  }
  const entry = stat(destination);
  if (entry?.isFile() && entry.nlink > 1) {
    throw new UnsafeDestination(`Refusing to write ${path}${destination === path ? "" : ` -> ${destination}`} because it has multiple hard links. Replace it with a standalone file.`);
  }
  return destination;
}

export function replaceFile(path: string, value: string | Uint8Array, beforeRename?: () => void) {
  publishFile(path, value, (file) => {
    beforeRename?.();
    renameSync(file, path);
  });
}

export function createFile(path: string, value: string | Uint8Array, link = linkSync) {
  return publishFile(path, value, (file) => {
    try {
      link(file, path);
      return true;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "EEXIST") return false;
      if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EXDEV") throw error;
    }

    // A rename would overwrite a concurrent winner. Reserve the final name exclusively.
    let handle: number;
    try {
      handle = openSync(path, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
    try {
      writeFileSync(handle, value);
      fsyncSync(handle);
      return true;
    } finally {
      closeSync(handle);
    }
  });
}

function publishFile<T>(path: string, value: string | Uint8Array, publish: (file: string) => T) {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true });
  const temporary = mkdtempSync(join(directory, ".atlas-write-"));
  const temporaryIdentity = fileIdentity(temporary);
  const file = join(temporary, "new");
  let identity: string | undefined;
  try {
    const mode = stat(path)?.mode ?? 0o666;
    const handle = openSync(file, "wx", mode);
    try {
      identity = fileIdentity(file);
      writeFileSync(handle, value);
    } finally {
      closeSync(handle);
    }
    return publish(file);
  } finally {
    if (fileIdentity(temporary) === temporaryIdentity) {
      const latest = fileIdentity(file);
      if (latest !== undefined && latest === identity) unlinkSync(file);
      try {
        rmdirSync(temporary);
      } catch (error) {
        if (!["ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        throw new Error(`Unexpected entries in temporary write directory ${temporary}. Inspect it for manual cleanup.`, { cause: error });
      }
    }
  }
}
