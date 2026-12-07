import { lstatSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export function geminiSystemPaths(
  root: string,
  env: NodeJS.ProcessEnv,
): { systemSettings: string; systemDefaults: string } {
  const systemSettings = resolve(
    root,
    env.GEMINI_CLI_SYSTEM_SETTINGS_PATH || defaultSystemSettings(),
  )

  const systemDefaults = resolve(
    root,
    env.GEMINI_CLI_SYSTEM_DEFAULTS_PATH ||
      join(dirname(systemSettings), 'system-defaults.json'),
  )

  return { systemSettings, systemDefaults }
}

function defaultSystemSettings(): string {
  if (process.platform === 'darwin')
    return '/Library/Application Support/GeminiCli/settings.json'
  if (process.platform === 'win32')
    return 'C:\\ProgramData\\gemini-cli\\settings.json'

  return '/etc/gemini-cli/settings.json'
}

export function secureGeminiSystemFile(file: string): boolean {
  // Gemini accepts root-owned POSIX settings and ancestors that are not
  // writable by group or others. Check both sides of any symlink.
  for (const candidate of new Set([file, realpathSync(file)])) {
    let path = candidate

    while (true) {
      const link = lstatSync(path)
      const entry = link.isSymbolicLink() ? statSync(path) : link

      const expectedType =
        path === candidate ? entry.isFile() : entry.isDirectory()

      if (
        !expectedType ||
        link.uid !== 0 ||
        entry.uid !== 0 ||
        (entry.mode & 0o022) !== 0
      )
        return false

      const parent = dirname(path)

      if (parent === path) break

      path = parent
    }
  }

  return true
}
