import { test as bunTest } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// Suites that import `test` from here run each case twice: once with homes at
// their real path and once with homes reached through a symlink. The linked run
// creates its own link, so it also covers Linux, where the temp folder is real.
type Mode = "real" | "linked";
const modes: Mode[] = ["real", "linked"];
let mode: Mode = "real";
const created: string[] = [];

type Body = () => void | Promise<unknown>;
type Options = number | { timeout?: number };

function register(name: string, body: Body, options?: Options) {
  for (const each of modes) {
    bunTest(`${name} [${each} home]`, async () => {
      mode = each;
      try {
        return await body();
      } finally {
        mode = "real";
        removeFixtures();
      }
    }, options);
  }
}

// Like bun's test.each: a case that is an array spreads into arguments, and
// %s, %d, %i or %p in the name takes each argument in order.
const each = ((cases: readonly unknown[]) => (name: string, body: (...args: unknown[]) => void | Promise<unknown>, options?: Options) => {
  for (const item of cases) {
    const args = Array.isArray(item) ? item : [item];
    const label = args.reduce<string>((text, value) => text.replace(/%[sdip]/, String(value)), name);
    register(label, () => body(...args), options);
  }
}) as unknown as typeof bunTest.each;

const skipIf = (condition: boolean) => (name: string, body: Body, options?: Options) => {
  if (!condition) return register(name, body, options);
  for (const each of modes) bunTest.skip(`${name} [${each} home]`, body, options);
};

export const test = Object.assign(register, { each, skipIf });

// A directory at its real path, for project roots and sources.
export function directory(prefix: string) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  created.push(path);
  return path;
}

// A home directory. In the linked run it is spelled through a symlink whose
// target is the real directory, the way a home can sit behind /home or /tmp.
export function homeDirectory(prefix: string) {
  const real = directory(prefix);
  if (mode === "real") return real;
  const links = directory("atlas-link-");
  const link = join(links, basename(real));
  symlinkSync(real, link, "dir");
  return link;
}

export function removeFixtures() {
  for (const path of created.splice(0)) rmSync(path, { recursive: true, force: true });
}
