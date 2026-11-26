const reserved = new Set([".atlas", ".agents", ".claude", ".git", "node_modules"]);

export function validateScopePath(path: string) {
  const invalidPart = path.split("/").some((part) =>
    !part || part === "." || part === ".." || reserved.has(part.toLowerCase()) ||
    (process.platform === "win32" && (/[:<>|?*"]/.test(part) || /[. ]$/.test(part))));
  if (invalidPart || /^[a-z]:/i.test(path) || /[\\\x00-\x1f\x7f\u2028\u2029]/.test(path)) {
    throw new Error(`Invalid scope path ${JSON.stringify(path)}. Use a normalized project-relative directory outside .atlas, .agents, .claude, .git and node_modules.`);
  }
}
