import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// A location in the two forms Atlas needs. The written form keeps the spelling
// the user or host gave, so records and messages stay portable across machines
// where the same home is reached through different links. The resolved form
// follows every link and is the one safety checks and equality rely on.
export type PathValue = { written: string; resolved: string };

const unresolvableCodes = new Set(["ENOENT", "ELOOP", "ENOTDIR", "EACCES", "EPERM"]);

// A dangling link, a link loop, a file used as a folder or a folder Atlas may
// not search all mean the path cannot be resolved. Callers ignore such a path
// where it is optional and refuse to write through it.
export function isUnresolvable(error: unknown) {
  return unresolvableCodes.has((error as NodeJS.ErrnoException)?.code ?? "");
}

export function inside(root: string, path: string) {
  const route = relative(root, path);
  return !isAbsolute(route) && route !== ".." && !route.startsWith(`..${sep}`);
}

// Resolve existing ancestors even when the target doesn't exist yet.
export function physicalPath(path: string): string {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(physicalPath(parent), relative(parent, path));
}

export function tryPhysicalPath(path: string) {
  try {
    return physicalPath(path);
  } catch (error) {
    if (isUnresolvable(error)) return undefined;
    throw error;
  }
}

export function pathValue(path: string, base?: string): PathValue {
  const written = base === undefined ? resolve(path) : resolve(base, path);
  return { written, resolved: physicalPath(written) };
}

export function tryPathValue(path: string, base?: string): PathValue | undefined {
  const written = base === undefined ? resolve(path) : resolve(base, path);
  const resolved = tryPhysicalPath(written);
  return resolved === undefined ? undefined : { written, resolved };
}

// Both forms must stay inside the root. The written form may be spelled from
// either form of the root, since callers build some paths from the resolved root.
export function contains(root: PathValue, path: PathValue) {
  return (inside(root.written, path.written) || inside(root.resolved, path.written)) && inside(root.resolved, path.resolved);
}

function portable(route: string) {
  return route.split(sep).join("/") || ".";
}

// Stored routes follow one rule. A route inside the anchor is a plain relative
// path, read from the written anchor so messages keep the user's spelling, and
// it names the same place from either form. A route that leaves the anchor
// starts with "..", and those steps climb whichever folder the anchor really is,
// so it is stored and read relative to the resolved anchor. That matches what
// Atlas has always done for skills. Guidance sources were once stored from the
// written anchor, so such a source has a second reading from the written anchor.
// Its reader picks the reading that holds the pinned content and refuses to guess.
export function anchorRoute(anchor: PathValue, path: string) {
  if (inside(anchor.written, path)) return portable(relative(anchor.written, path));
  if (inside(anchor.resolved, path)) return portable(relative(anchor.resolved, path));
  // A path spelled through another link to the anchor, such as /home for /var/home.
  for (let ancestor = path; ; ancestor = dirname(ancestor)) {
    if (tryPhysicalPath(ancestor) === anchor.resolved) return portable(relative(ancestor, path));
    if (dirname(ancestor) === ancestor) break;
  }
  return portable(relative(anchor.resolved, path));
}

function leavesAnchor(route: string) {
  return route === ".." || route.startsWith("../");
}

// The folder a stored route is read from. See anchorRoute for the rule.
export function anchorBase(anchor: PathValue, route: string) {
  return leavesAnchor(route) ? anchor.resolved : anchor.written;
}

export function anchorPath(anchor: PathValue, route: string) {
  return resolve(anchorBase(anchor, route), route);
}

// Every place a guidance source route may name: the reading by the rule first,
// then the written reading earlier versions used for routes that leave the anchor.
export function anchorReadings(anchor: PathValue, route: string) {
  const readings = [anchorPath(anchor, route)];
  if (leavesAnchor(route)) readings.push(resolve(anchor.written, route));
  return [...new Set(readings)];
}

// Whether a path exists. A path Atlas cannot reach counts as missing.
export function exists(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch (error) {
    if (isUnresolvable(error)) return false;
    throw error;
  }
}

// Two spellings name the same place when their resolved forms match.
export function samePlace(first: string, second: string) {
  if (first === second) return true;
  const resolved = tryPhysicalPath(first);
  return resolved !== undefined && resolved === tryPhysicalPath(second);
}

// A short label for messages: relative when the path is spelled from either
// form of the root, and the full path otherwise.
export function displayPath(root: PathValue, path: string, prefix = "") {
  const base = [root.written, root.resolved].find((form) => inside(form, path));
  return base === undefined ? path : prefix + relative(base, path);
}
