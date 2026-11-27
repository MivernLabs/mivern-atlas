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

// A source that guidance pins read from one folder and skills from another.
export type SourceConflict = { alias: string; guidance: string; skill: string; skills: readonly string[] };

// Upgrading atlas.json to schema 2 keeps each source whose route leaves the
// root naming the folder its users read under schema 1: guidance pins read it
// from the root as written, skills from the root's resolved path. Schema 2
// reads one folder per source, so a source both read from different folders is
// a conflict the user resolves before Atlas writes the file. An absolute schema
// 1 source has one reading.
export function planUpgrade(anchor: PathValue, raw: Manifest, previous: Manifest, skillUses: () => ReadonlyMap<string, readonly string[]>) {
  const conflicts: SourceConflict[] = [];
  if (previous.schema !== 1) return { previous, manifest: previous, conflicts };
  const sources = previous.sources === undefined ? undefined : { ...previous.sources };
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
      const pinned = isPinned(previous, alias);
      uses ??= skillUses();
      const skills = uses.get(alias) ?? [];
      if (pinned && skills.length > 0) conflicts.push({ alias, guidance, skill, skills });
      if (pinned || skills.length === 0) folder = guidance;
    }
    sources![alias] = resolve(anchor.resolved, route) === folder ? route : anchorRoute(anchor, folder);
  }
  const manifest = { ...previous, schema: manifestSchema, ...(sources === undefined ? {} : { sources }) } satisfies Manifest;
  return { previous, manifest, conflicts };
}

export function isPinned(manifest: Manifest, alias: string) {
  return [manifest.packs, ...Object.values(manifest.scopes ?? {}).map(({ packs }) => packs)]
    .some((group) => Object.keys(group).some((name) => name.startsWith(`${alias}/`)));
}

// Explain each conflict in plain sentences. `stopping` is for a command that
// stopped; otherwise the text is a warning from a command that only reads.
// `flags` holds the scope options the command received, so the advice targets
// the same profile.
export function conflictMessage(label: string, conflicts: readonly SourceConflict[], stopping: boolean, flags: string) {
  return conflicts.map(({ alias, guidance, skill, skills }) =>
    `${label} uses schema 1, and its source ${alias} names one folder for guidance packs (${guidance}) and another for skills (${skill}). ` +
    `Atlas writes schema 2, which reads one folder per source, so ${stopping ? "this command stopped before writing" : "commands that write atlas.json stop until this is fixed"}. ` +
    `These skills use the source: ${skills.join(", ")}. ` +
    `Remove them with atlas skill remove${flags}, ${stopping ? "run this command again" : "run the write again"}, then add them back from ${skill} ` +
    `under a new source name with atlas source add${flags} and atlas skill add${flags}, with any --host or --name choices you used before.`,
  ).join("\n");
}
