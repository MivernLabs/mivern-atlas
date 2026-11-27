import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { readBytes, replaceFile, stat } from "./files.ts";
import { isUnresolvable } from "./paths.ts";

// atlas migrate changes several state files that cannot be replaced together.
// It first copies each one into .atlas/migration-backup, then writes a record
// naming the copies and a digest of each file it means to write. A failed
// write restores the copies at once. If migrate was killed, every command
// except atlas migrate --restore stops until the user restores the backup,
// which puts back only files that still hold what migrate wrote.
const backupFolder = "migration-backup";
const stateFiles = new Set([
  "atlas.json", "atlas.lock.json", "atlas.skills.json", "atlas.skills.lock.json",
  ".atlas/atlas.json", ".atlas/atlas.lock.json", ".atlas/atlas.skills.json", ".atlas/atlas.skills.lock.json",
  ".atlas/skill-installs.json",
]);

type BackupFile = { path: string; sha256: string; copy?: string };
type BackupRecord = { files: BackupFile[] };
export type PlannedWrite = { path: string; value: string };

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

function relativeTo(root: string, path: string) {
  const route = posix.relative(root.split("\\").join("/"), path.split("\\").join("/"));
  if (!stateFiles.has(route)) throw new Error(`Unexpected migration path ${path}.`);
  return route;
}

function folderOf(root: string) {
  return join(root, ".atlas", backupFolder);
}

function recordOf(root: string) {
  return join(folderOf(root), "record.json");
}

// The backup folder when a record shows an interrupted migrate.
export function interruptedMigration(root: string) {
  try {
    return stat(recordOf(root)) === undefined ? undefined : folderOf(root);
  } catch (error) {
    // The commands report a .atlas that is not a folder themselves.
    if (isUnresolvable(error)) return undefined;
    throw error;
  }
}

// Write each file, keeping copies until all of them are written. A failure
// restores the copies and rethrows. `before` runs before each write, for tests.
export function writeWithBackup(root: string, writes: PlannedWrite[], before?: (path: string) => void) {
  const folder = folderOf(root);
  // A folder without a record stopped while copying, before any file changed.
  if (stat(folder) && !stat(recordOf(root))) rmSync(folder, { recursive: true });
  mkdirSync(folder);
  const record: BackupRecord = {
    files: writes.map(({ path, value }, index) => {
      const current = readBytes(path);
      if (current !== undefined) writeFileSync(join(folder, String(index)), current, { flag: "wx" });
      return { path: relativeTo(root, path), sha256: digest(value), ...(current === undefined ? {} : { copy: String(index) }) };
    }),
  };
  // replaceFile renames a finished temporary file, so a reader never sees half a record.
  replaceFile(recordOf(root), JSON.stringify(record) + "\n");
  try {
    for (const { path, value } of writes) {
      before?.(path);
      replaceFile(path, value);
    }
  } catch (error) {
    try {
      restore(root, folder, record);
    } catch (failure) {
      throw new Error(`${messageOf(error)} Restoring the backup also failed: ${messageOf(failure)} The backup stays in ${folder}. Run atlas migrate --restore.`, { cause: error });
    }
    throw error;
  }
  rmSync(folder, { recursive: true });
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function restore(root: string, folder: string, record: BackupRecord) {
  for (const { path, copy } of record.files) {
    const target = join(root, path);
    if (copy === undefined) rmSync(target, { force: true });
    else replaceFile(target, readFileSync(join(folder, copy)));
  }
  rmSync(folder, { recursive: true });
}

function readRecord(root: string, folder: string): BackupRecord {
  const file = recordOf(root);
  const invalid = () => new Error(`Cannot read the atlas migrate backup record ${file}. Inspect or delete ${folder} before running Atlas.`);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw invalid();
  }
  const files = (value as BackupRecord | null)?.files;
  if (!Array.isArray(files) || !files.every((entry) => entry !== null && typeof entry === "object" &&
      typeof entry.path === "string" && stateFiles.has(entry.path) && typeof entry.sha256 === "string" && /^[a-f0-9]{64}$/.test(entry.sha256) &&
      (entry.copy === undefined || (typeof entry.copy === "string" && /^\d+$/.test(entry.copy) && stat(join(folder, entry.copy))?.isFile())))) {
    throw invalid();
  }
  return { files };
}

// atlas migrate --restore: put back the files of an interrupted migrate that
// still hold what it wrote, or that it had not written yet.
export function restoreMigration(root: string) {
  const folder = folderOf(root);
  if (interruptedMigration(root) === undefined) return "No atlas migrate backup to restore.";
  const record = readRecord(root, folder);
  const changed = record.files.filter(({ path, sha256, copy }) => {
    const current = readBytes(join(root, path));
    const original = copy === undefined ? undefined : readFileSync(join(folder, copy));
    const untouched = current === undefined ? original === undefined : original !== undefined && current.equals(original);
    return !untouched && (current === undefined || digest(current) !== sha256);
  }).map(({ path }) => path);
  if (changed.length > 0) {
    throw new Error(`${changed.join(", ")} changed after the interrupted atlas migrate, so the backup in ${folder} was not restored. Inspect those files and the backup.`);
  }
  restore(root, folder, record);
  return "Restored the files the interrupted atlas migrate had changed. Run atlas migrate again.";
}
