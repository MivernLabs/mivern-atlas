import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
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

export function replaceFile(path: string, value: string | Uint8Array) {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true });
  const temporary = mkdtempSync(join(directory, ".atlas-write-"));
  try {
    const file = join(temporary, "new");
    writeFileSync(file, value, { mode: stat(path)?.mode ?? 0o666 });
    renameSync(file, path);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
