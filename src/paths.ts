import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// A location in the two forms Atlas needs. The written form keeps the spelling
// the user or host gave, so records and messages stay portable across machines
// where the same home is reached through different links. The resolved form
// follows every link and is the one safety checks and equality rely on.
export type PathValue = { written: string; resolved: string };

const unresolvableCodes = new Set(["ENOENT", "ELOOP", "ENOTDIR"]);

// A dangling link, a link loop or a file used as a folder all mean the path
// cannot be resolved. Callers decide whether to ignore or refuse it.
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

// The route to store for a path relative to an anchor. It keeps the written
// spelling below the anchor and resolves only what is needed to relate a path
// spelled through another form of the anchor, such as a physical working
// directory under a home given through a link.
export function anchorRoute(anchor: PathValue, path: string) {
  if (inside(anchor.written, path)) return portable(relative(anchor.written, path));
  if (inside(anchor.resolved, path)) return portable(relative(anchor.resolved, path));
  for (let ancestor = path; ; ancestor = dirname(ancestor)) {
    if (tryPhysicalPath(ancestor) === anchor.resolved) return portable(relative(ancestor, path));
    if (dirname(ancestor) === ancestor) break;
  }

  // Outside the anchor, keep the written relation when it reads back the same
  // from the resolved anchor. Otherwise its ".." steps climb the link's
  // spelling, so relate the resolved forms instead when that reads back.
  const written = relative(anchor.written, path);
  const target = tryPhysicalPath(path);
  if (target === undefined || tryPhysicalPath(resolve(anchor.resolved, written)) === target) return portable(written);
  for (const candidate of [relative(anchor.resolved, path), relative(anchor.resolved, target)]) {
    if (tryPhysicalPath(resolve(anchor.written, candidate)) === target) return portable(candidate);
  }
  return portable(written);
}

// A short label for messages: relative when the path is spelled from either
// form of the root, and the full path otherwise.
export function displayPath(root: PathValue, path: string, prefix = "") {
  const base = [root.written, root.resolved].find((form) => inside(form, path));
  return base === undefined ? path : prefix + relative(base, path);
}
