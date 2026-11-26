import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const packs = join(import.meta.dir, "..", "packs");

function markdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith(".md") ? [path] : [];
  });
}

// Packs render into project AGENTS.md files, and projects often run `git diff --check` on them.
test("bundled pack and skill Markdown has no trailing whitespace", () => {
  const offending = markdownFiles(packs).flatMap((file) =>
    readFileSync(file, "utf8").split("\n").flatMap((line, index) =>
      /[ \t]+$/.test(line) ? [`${relative(packs, file)}:${index + 1}`] : []));

  expect(offending).toEqual([]);
});
