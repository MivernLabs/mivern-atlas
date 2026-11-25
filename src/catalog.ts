import core from "../packs/core/1.0.0.md" with { type: "text" };
import react from "../packs/react/1.0.0.md" with { type: "text" };

export type Pack = { name: string; version: string; markdown: string };

// Append new versions after older ones so existing projects can still sync.
const packs: readonly Pack[] = [
  { name: "core", version: "1.0.0", markdown: core },
  { name: "react", version: "1.0.0", markdown: react },
];

export function resolvePack(name: string, version?: string): Pack {
  const pack = packs.findLast(
    (candidate) => candidate.name === name && (version === undefined || candidate.version === version),
  );
  if (!pack) {
    throw new Error(
      version === undefined
        ? `Unknown pack "${name}". Available: ${[...new Set(packs.map((entry) => entry.name))].join(", ")}.`
        : `Pack ${name}@${version} is unavailable in this Atlas build. Use a build that includes the pin.`,
    );
  }
  return pack;
}
