import { isAbsolute, relative, resolve, sep } from "node:path";
import { manifestSchema, type Manifest } from "./manifest.ts";
import { anchorPath, anchorRoute, leavesAnchor, pathValue, samePlace, type PathValue } from "./paths.ts";
import { sha256 } from "./guidance.ts";

// A schema 1 personal manifest may hold absolute sources. Earlier versions read
// them as routes relative to the home as written, and schema 2 stores them as
// routes too.
export function manifestRoutes(manifest: Manifest, root: string, user: boolean) {
  if (!user || !manifest.sources) return manifest;
  const sources = { ...manifest.sources };
  for (const [alias, source] of Object.entries(sources)) {
    if (typeof source !== "string" || !isAbsolute(source)) continue;
    sources[alias] = manifest.schema === 1 ? relative(root, source).split(sep).join("/") || "." : anchorRoute(pathValue(root), source);
  }
  return { ...manifest, sources };
}

// The generated name for a source at this route. When another source already
// holds that name, hash the route with a counter until the name is free.
export function generatedAlias(route: string, taken: (name: string) => boolean) {
  for (let counter = 0; ; counter++) {
    const name = `local-${sha256(counter === 0 ? route : `${route}\n${counter}`).slice(0, 12)}`;
    if (!taken(name)) return name;
  }
}

// Upgrading atlas.json to schema 2 keeps each source whose route leaves the
// root naming the folder its users read under schema 1: guidance pins read it
// from the root as written, skills from the root's resolved path. When both
// read one source from different folders, the source keeps the guidance folder
// and its skills need their own source, a split only atlas migrate performs.
// An absolute schema 1 source has one reading.
export function planUpgrade(anchor: PathValue, raw: Manifest, previous: Manifest, skillUses: () => ReadonlyMap<string, readonly string[]>) {
  const moves = new Map<string, string>();
  if (previous.schema !== 1) return { previous, manifest: previous, moves };
  const sources = previous.sources === undefined ? undefined : { ...previous.sources };
  const splits: { alias: string; folder: string }[] = [];
  let uses: ReadonlyMap<string, readonly string[]> | undefined;
  for (const [alias, route] of Object.entries(sources ?? {})) {
    if (typeof route !== "string") continue;
    const written = raw.sources?.[alias];
    if (typeof written === "string" && isAbsolute(written)) {
      sources![alias] = anchorRoute(anchor, written);
      continue;
    }
    if (!leavesAnchor(route)) continue;
    const guidance = resolve(anchor.written, route);
    const skill = resolve(anchor.resolved, route);
    let folder = skill;
    if (!samePlace(guidance, skill)) {
      const pinned = [previous.packs, ...Object.values(previous.scopes ?? {}).map(({ packs }) => packs)]
        .some((group) => Object.keys(group).some((name) => name.startsWith(`${alias}/`)));
      uses ??= skillUses();
      const used = (uses.get(alias)?.length ?? 0) > 0;
      if (pinned && used) splits.push({ alias, folder: skill });
      if (pinned || !used) folder = guidance;
    }
    sources![alias] = resolve(anchor.resolved, route) === folder ? route : anchorRoute(anchor, folder);
  }
  for (const { alias, folder } of splits) {
    const route = anchorRoute(anchor, folder);
    const existing = Object.entries(sources!).find(([name, source]) => name !== alias && typeof source === "string" &&
      samePlace(anchorPath(anchor, source), folder))?.[0];
    const name = existing ?? generatedAlias(route, (candidate) => Object.hasOwn(sources!, candidate));
    if (existing === undefined) sources![name] = route;
    moves.set(alias, name);
  }
  const manifest = { ...previous, schema: manifestSchema, ...(sources === undefined ? {} : { sources }) } satisfies Manifest;
  return { previous, manifest, moves };
}
