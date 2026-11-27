import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileIdentity, readBytes, replaceFile, stat } from "./files.ts";
import { isUnresolvable } from "./paths.ts";

// atlas migrate changes several state files that cannot be replaced together.
// It first copies each one into .atlas/migration-backup and writes a record of
// them last. Any later Atlas command for the scope that finds the record from
// a migrate that is no longer running restores the copies, so an interrupted
// migrate leaves the files exactly as they were before it.
const backupFolder = "migration-backup";
const stateFiles = new Set([
  "atlas.json", "atlas.lock.json", "atlas.skills.json", "atlas.skills.lock.json",
  ".atlas/atlas.json", ".atlas/atlas.lock.json", ".atlas/atlas.skills.json", ".atlas/atlas.skills.lock.json",
  ".atlas/skill-installs.json",
]);
const lockFolders = new Set([".atlas/.write-lock", ".atlas/.skill-write-lock"]);

type BackupRecord = {
  pid: number;
  files: { path: string; copy?: string }[];
  locks: { path: string; identity: string }[];
};
export type PlannedWrite = { path: string; value: string };

function relativeTo(root: string, path: string) {
  const route = posix.relative(root.split("\\").join("/"), path.split("\\").join("/"));
  if (!stateFiles.has(route) && !lockFolders.has(route)) throw new Error(`Unexpected migration path ${path}.`);
  return route;
}

// Write each file, keeping copies until all of them are written. A failure
// restores the copies and rethrows. `before` runs before each write, for tests.
export function writeWithBackup(root: string, writes: PlannedWrite[], locks: string[], before?: (path: string) => void) {
  const folder = join(root, ".atlas", backupFolder);
  mkdirSync(folder);
  const record: BackupRecord = {
    pid: process.pid,
    files: writes.map(({ path }, index) => {
      const current = readBytes(path);
      if (current !== undefined) writeFileSync(join(folder, String(index)), current, { flag: "wx" });
      return { path: relativeTo(root, path), ...(current === undefined ? {} : { copy: String(index) }) };
    }),
    locks: locks.map((path) => ({ path: relativeTo(root, path), identity: fileIdentity(path)! })),
  };
  // The record goes last, so a record always lists complete copies.
  replaceFile(join(folder, "record.json"), JSON.stringify(record) + "\n");
  try {
    for (const { path, value } of writes) {
      before?.(path);
      replaceFile(path, value);
    }
  } catch (error) {
    restore(root, folder, record);
    throw error;
  }
  rmSync(folder, { recursive: true });
}

function restore(root: string, folder: string, record: BackupRecord, releaseLocks = false) {
  for (const { path, copy } of record.files) {
    const target = join(root, relativeTo(root, join(root, path)));
    if (copy === undefined) rmSync(target, { force: true });
    else replaceFile(target, readFileSync(join(folder, copy)));
  }
  // Locks a killed migrate left behind. A running one releases its own.
  for (const { path, identity } of releaseLocks ? record.locks : []) {
    const lock = join(root, relativeTo(root, join(root, path)));
    if (fileIdentity(lock) === identity) rmSync(lock, { recursive: true });
  }
  rmSync(folder, { recursive: true });
}

function running(pid: number) {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

// Restore the state an interrupted atlas migrate left behind, and say so.
export function recoverMigration(root: string) {
  const folder = join(root, ".atlas", backupFolder);
  let entry;
  try {
    entry = stat(folder);
  } catch (error) {
    // The commands report a .atlas that is not a folder themselves.
    if (isUnresolvable(error)) return undefined;
    throw error;
  }
  if (!entry?.isDirectory()) return undefined;
  const raw = readBytes(join(folder, "record.json"));
  if (raw === undefined) {
    // The copies were incomplete, so migrate had not changed any file yet.
    rmSync(folder, { recursive: true });
    return "Removed the backup of an atlas migrate that stopped before changing files.";
  }
  const record = JSON.parse(raw.toString("utf8")) as BackupRecord;
  if (running(record.pid)) throw new Error(`atlas migrate is running as process ${record.pid}. Wait for it to finish.`);
  restore(root, folder, record, true);
  return "Restored the files an interrupted atlas migrate had changed. Run atlas migrate again.";
}
