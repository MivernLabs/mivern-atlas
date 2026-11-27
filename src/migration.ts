import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileIdentity, readBytes, replaceFile, stat } from "./files.ts";

// atlas migrate changes several state files that cannot be replaced together.
// It first records the write locks it holds in .atlas/migration-backup/locks.json,
// copies each file it will change, then writes record.json naming the copies and
// a digest of each file it means to write. A failed write restores the copies at
// once when the files still hold what migrate wrote. If migrate was killed, every
// command except atlas migrate --restore stops until the user restores, which
// removes the locks migrate left and puts back the files that still hold what it
// wrote. On success migrate deletes the record first, then the copies, and
// removes the folder after it releases its locks.
const backupFolder = "migration-backup";
const stateFiles = new Set([
  "atlas.json", "atlas.lock.json", "atlas.skills.json", "atlas.skills.lock.json",
  ".atlas/atlas.json", ".atlas/atlas.lock.json", ".atlas/atlas.skills.json", ".atlas/atlas.skills.lock.json",
  ".atlas/skill-installs.json",
]);
const manifests = new Set(["atlas.json", ".atlas/atlas.json"]);
const lockFolders = new Set([".atlas/.write-lock", ".atlas/.skill-write-lock"]);

type BackupFile = { path: string; sha256: string; copy?: string; absent?: true };
type BackupLock = { path: string; identity: string };
type BackupRecord = { files: BackupFile[]; locks: BackupLock[] };
export type PlannedWrite = { path: string; value: string };

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

// Quote a path for a command line the user can paste.
export function shellWord(value: string) {
  return /^[\w./@:=+-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

function relativeTo(root: string, path: string, allowed: Set<string>) {
  const route = posix.relative(root.split("\\").join("/"), path.split("\\").join("/"));
  if (!allowed.has(route)) throw new Error(`Unexpected migration path ${path}.`);
  return route;
}

const folderOf = (root: string) => join(root, ".atlas", backupFolder);
const recordOf = (root: string) => join(folderOf(root), "record.json");
const locksOf = (root: string) => join(folderOf(root), "locks.json");

function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code;
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// What blocks commands: a record, or locks a killed migrate left. Any error
// other than a missing path counts as a backup Atlas cannot read.
export type BlockingMigration = { folder: string; locks: string[]; unreadable?: string };

export function blockingMigration(root: string): BlockingMigration | undefined {
  const folder = folderOf(root);
  try {
    if (!stat(folder)) return undefined;
    const locks = () => {
      try {
        return leftoverLocks(root, readLocks(root));
      } catch (error) {
        // A record that does not parse still shows an interrupted migrate. --restore explains it.
        if (errorCode(error) === undefined) return [];
        throw error;
      }
    };
    if (stat(recordOf(root))) return { folder, locks: locks() };
    if (!stat(locksOf(root))) return undefined;
    const left = locks();
    return left.length > 0 ? { folder, locks: left } : undefined;
  } catch (error) {
    const code = errorCode(error);
    // These mean the folder cannot exist, as with a home that is a broken link.
    if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") return undefined;
    return { folder, locks: [], unreadable: code ?? messageOf(error) };
  }
}

export function blockingMessage(blocking: BlockingMigration, flags: string) {
  if (blocking.unreadable !== undefined) {
    return `Atlas cannot read the atlas migrate backup in ${blocking.folder} (${blocking.unreadable}). Fix its permissions, then run atlas migrate --restore${flags}.`;
  }
  const locks = blocking.locks.length === 0 ? "" : ` It also left ${blocking.locks.join(" and ")}, which --restore removes.`;
  return `An interrupted atlas migrate left a backup in ${blocking.folder}. Run atlas migrate --restore${flags}.${locks}`;
}

function invalid(root: string, file: string) {
  return new Error(`Cannot read the atlas migrate backup record ${file}. Inspect or delete ${folderOf(root)} before running Atlas.`);
}

function parse(root: string, file: string) {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    throw invalid(root, file);
  }
}

function validLocks(value: unknown): value is BackupLock[] {
  return Array.isArray(value) && value.every((lock) => lock !== null && typeof lock === "object" &&
    typeof lock.path === "string" && lockFolders.has(lock.path) && typeof lock.identity === "string" && /^[a-f0-9]{64}$/.test(lock.identity));
}

function readLocks(root: string): BackupLock[] {
  const file = present(root, recordOf(root)) ? recordOf(root) : locksOf(root);
  const value = parse(root, file) as { locks?: unknown } | null;
  if (!validLocks(value?.locks)) throw invalid(root, file);
  return value!.locks as BackupLock[];
}

// Whether a backup file exists. Any error but a missing path means Atlas cannot read the backup.
function present(root: string, path: string) {
  try {
    return stat(path) !== undefined;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw invalid(root, path);
  }
}

function leftoverLocks(root: string, locks: BackupLock[]) {
  return locks.filter(({ path, identity }) => fileIdentity(join(root, path)) === identity).map(({ path }) => join(root, path));
}

function readRecord(root: string): BackupRecord {
  const file = recordOf(root);
  const value = parse(root, file) as { files?: unknown; locks?: unknown } | null;
  const files = value?.files;
  const folder = folderOf(root);
  const valid = Array.isArray(files) && files.length > 0 && validLocks(value?.locks) &&
    files.some((entry) => manifests.has(entry?.path)) && new Set(files.map((entry) => entry?.path)).size === files.length &&
    files.every((entry) => entry !== null && typeof entry === "object" && typeof entry.path === "string" && stateFiles.has(entry.path) &&
      typeof entry.sha256 === "string" && /^[a-f0-9]{64}$/.test(entry.sha256) &&
      ((entry.absent === true && entry.copy === undefined) ||
        (entry.absent === undefined && typeof entry.copy === "string" && /^\d+$/.test(entry.copy) && stat(join(folder, entry.copy))?.isFile())));
  if (!valid) throw invalid(root, file);
  return { files: files as BackupFile[], locks: value!.locks as BackupLock[] };
}

// Files that hold neither their original content nor what migrate wrote.
function editedFiles(root: string, record: BackupRecord) {
  const folder = folderOf(root);
  return record.files.filter(({ path, sha256, copy }) => {
    const current = readBytes(join(root, path));
    const original = copy === undefined ? undefined : readFileSync(join(folder, copy));
    const untouched = current === undefined ? original === undefined : original !== undefined && current.equals(original);
    return !untouched && (current === undefined || digest(current) !== sha256);
  }).map(({ path }) => path);
}

// Delete the record first, so an interruption here leaves no record that blocks commands.
function discardCopies(root: string) {
  const folder = folderOf(root);
  rmSync(recordOf(root), { force: true });
  for (const name of readdirSync(folder)) if (/^\d+$/.test(name)) rmSync(join(folder, name), { force: true });
}

// Put the copies back when every file still holds its original or what migrate wrote.
function restoreFiles(root: string, record: BackupRecord) {
  const edited = editedFiles(root, record);
  if (edited.length > 0) {
    throw new Error(`${edited.join(", ")} changed after atlas migrate wrote ${edited.length === 1 ? "it" : "them"}, so the backup in ${folderOf(root)} was not restored. Inspect those files and the backup.`);
  }
  for (const { path, copy } of record.files) {
    const target = join(root, path);
    if (copy === undefined) rmSync(target, { force: true });
    else replaceFile(target, readFileSync(join(folderOf(root), copy)));
  }
  discardCopies(root);
}

// Write each file, keeping copies until all of them are written. A failure
// restores the copies and rethrows. `step` runs before each write and between
// the stages, so tests can interrupt migrate at each point.
export function writeWithBackup(root: string, writes: PlannedWrite[], locks: string[], step?: (path: string) => void) {
  const folder = folderOf(root);
  // A folder without a record never blocked commands. Start a fresh one.
  if (stat(folder) && !stat(recordOf(root))) rmSync(folder, { recursive: true });
  mkdirSync(folder);
  const held = locks.map((path) => ({ path: relativeTo(root, path, lockFolders), identity: fileIdentity(path)! }));
  replaceFile(locksOf(root), JSON.stringify({ locks: held }) + "\n");
  const files = writes.map(({ path, value }, index): BackupFile => {
    const current = readBytes(path);
    if (current !== undefined) writeFileSync(join(folder, String(index)), current, { flag: "wx" });
    if (index === 0) step?.(join(folder, "copy"));
    return { path: relativeTo(root, path, stateFiles), sha256: digest(value), ...(current === undefined ? { absent: true as const } : { copy: String(index) }) };
  });
  // replaceFile renames a finished temporary file, so a reader never sees half a record.
  replaceFile(recordOf(root), JSON.stringify({ files, locks: held }) + "\n");
  try {
    for (const { path, value } of writes) {
      step?.(path);
      replaceFile(path, value);
    }
  } catch (error) {
    try {
      restoreFiles(root, { files, locks: held });
    } catch (failure) {
      throw new Error(`${messageOf(error)} Restoring the backup also failed: ${messageOf(failure)} The backup stays in ${folder}. Run atlas migrate --restore.`, { cause: error });
    }
    throw error;
  }
  step?.(join(folder, "written"));
  discardCopies(root);
  step?.(join(folder, "cleanup"));
}

// Remove the folder once migrate has released its locks.
export function removeBackupFolder(root: string) {
  if (!stat(recordOf(root))) rmSync(folderOf(root), { recursive: true, force: true });
}

// Before --restore takes the write locks: remove the locks a killed migrate
// left, when their identities match what it recorded. Stop on any other lock.
export function releaseLeftoverLocks(root: string) {
  if (!present(root, folderOf(root))) return;
  // A record is checked in full before anything changes, so a bad one is reported first.
  const locks = present(root, recordOf(root)) ? readRecord(root).locks : present(root, locksOf(root)) ? readLocks(root) : [];
  for (const { path, identity } of locks) {
    const lock = join(root, path);
    const current = fileIdentity(lock);
    if (current === undefined) continue;
    if (current !== identity) throw new Error(`${lock} does not belong to the interrupted atlas migrate. Confirm no Atlas process is writing and remove it, then rerun atlas migrate --restore.`);
    rmSync(lock, { recursive: true });
  }
}

// atlas migrate --restore, under both write locks.
export function restoreMigration(root: string) {
  const folder = folderOf(root);
  if (!present(root, folder)) return "No atlas migrate backup to restore.";
  if (!present(root, recordOf(root))) {
    rmSync(folder, { recursive: true });
    return `No files to restore. Removed the incomplete backup in ${folder}.`;
  }
  restoreFiles(root, readRecord(root));
  rmSync(folder, { recursive: true });
  return "Restored the files the interrupted atlas migrate had changed. Run atlas migrate again.";
}
