import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { inside, physicalPath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { readJsonFile } from './json-file.ts'

type Trust = 'trusted' | 'untrusted' | 'unknown'
type Rule = 'TRUST_FOLDER' | 'TRUST_PARENT' | 'DO_NOT_TRUST'

// Gemini 0.71.1 checks these settings before loading any project configuration.
export function geminiProjectTrust(
  root: string,
  home: string,
  env: NodeJS.ProcessEnv,
): Trust {
  if (
    env.GEMINI_RESTRICTED_MODE === 'true' ||
    env.GEMINI_CLI_TRUST_WORKSPACE === 'false'
  )
    return 'untrusted'

  if (env.GEMINI_CLI_TRUST_WORKSPACE === 'true') return 'trusted'

  try {
    const enabled = folderTrustEnabled(root, home, env)

    if (enabled === 'unknown') return 'unknown'
    if (!enabled) return 'trusted'

    const state =
      env.SANDBOX === 'sandbox-exec'
        ? join(home, '.cache', '.gemini')
        : join(home, '.gemini')

    const file = resolve(
      root,
      env.GEMINI_CLI_TRUSTED_FOLDERS_PATH || join(state, 'trustedFolders.json'),
    )

    const config = readJsonFile(physicalPath(file), 'JSON with comments')

    if (config === undefined) return 'untrusted'
    if (!record(config)) return 'unknown'

    return trustForFolder(root, config)
  } catch {
    // An unsafe or unreadable trust source cannot authorize a default write.
    return 'unknown'
  }
}

function folderTrustEnabled(
  root: string,
  home: string,
  env: NodeJS.ProcessEnv,
): boolean | 'unknown' {
  const systemSettings = resolve(
    root,
    env.GEMINI_CLI_SYSTEM_SETTINGS_PATH || defaultSystemSettings(),
  )

  const systemDefaults = resolve(
    root,
    env.GEMINI_CLI_SYSTEM_DEFAULTS_PATH ||
      join(dirname(systemSettings), 'system-defaults.json'),
  )

  const userSettings = join(home, '.gemini', 'settings.json')

  const layers = [
    { file: systemSettings, system: true },
    { file: userSettings, system: false },
    { file: systemDefaults, system: true },
  ]

  for (const { file, system } of layers) {
    if (system) {
      const disk = lstatSync(file, { throwIfNoEntry: false })

      if (disk === undefined) continue

      // Gemini checks Windows ACLs. Leave that case to the host for named writes.
      if (process.platform === 'win32') return 'unknown'
      if (!secureSystemFile(file)) continue
    }

    const config = readJsonFile(physicalPath(file), 'JSON with comments')

    if (config === undefined) continue
    if (!record(config)) return 'unknown'

    const security = config.security
    const trust = record(security) ? security.folderTrust : undefined
    const enabled = record(trust) ? trust.enabled : undefined

    if (typeof enabled === 'boolean') return enabled
  }

  return true
}

function defaultSystemSettings(): string {
  if (process.platform === 'darwin')
    return '/Library/Application Support/GeminiCli/settings.json'
  if (process.platform === 'win32')
    return 'C:\\ProgramData\\gemini-cli\\settings.json'

  return '/etc/gemini-cli/settings.json'
}

function secureSystemFile(file: string): boolean {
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

function trustForFolder(root: string, config: Record<string, unknown>): Trust {
  const rules = new Map<string, Rule>()

  for (const [path, rule] of Object.entries(config)) {
    if (
      rule !== 'TRUST_FOLDER' &&
      rule !== 'TRUST_PARENT' &&
      rule !== 'DO_NOT_TRUST'
    )
      return 'unknown'

    rules.set(normalizeTrustPath(resolve(root, path)), rule)
  }

  const location = normalizeTrustPath(realpathSync(root))
  let matched: { readonly length: number; readonly rule: Rule } | undefined

  for (const [path, rule] of rules) {
    const effective = rule === 'TRUST_PARENT' ? dirname(path) : path

    const directory = normalizeTrustPath(
      existsSync(effective) ? realpathSync(effective) : effective,
    )

    // Gemini ranks by the stored path length, even when TRUST_PARENT matches its parent.
    if (
      inside(directory, location) &&
      (matched === undefined || path.length > matched.length)
    )
      matched = { length: path.length, rule }
  }

  if (matched === undefined) return 'untrusted'

  return matched.rule === 'DO_NOT_TRUST' ? 'untrusted' : 'trusted'
}

function normalizeTrustPath(path: string): string {
  const normalized = path.replaceAll('\\', '/')

  return process.platform === 'darwin' || process.platform === 'win32'
    ? normalized.toLowerCase()
    : normalized
}
