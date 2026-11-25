import core from "../packs/core/1.0.0.md" with { type: "text" };
import react from "../packs/react/1.0.0.md" with { type: "text" };

export type Pack = { name: string; version: string; markdown: string };

// Retain older versions so existing project pins can still sync.
const packs: readonly Pack[] = [
  { name: "core", version: "1.0.0", markdown: core },
  { name: "react", version: "1.0.0", markdown: react },
];

export function resolvePack(name: string, version?: string): Pack {
  const candidates = packs.filter((candidate) => candidate.name === name);
  const pack = version === undefined
    ? candidates.sort((a, b) => Bun.semver.order(b.version, a.version))[0]
    : candidates.find((candidate) => candidate.version === version);
  if (!pack) {
    throw new Error(
      version === undefined
        ? `Unknown pack "${name}". Available: ${[...new Set(packs.map((entry) => entry.name))].join(", ")}.`
        : `Pack ${name}@${version} is unavailable in this Atlas build. Use a build that includes the pin.`,
    );
  }
  return pack;
}
