import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { inside, physicalPath } from '../files/index.ts'
import { geminiSystemPaths, secureGeminiSystemFile } from '../hosts/index.ts'
import { record } from '../json/index.ts'
import { expandGeminiSetting } from './gemini-env.ts'
import { readJsonFile } from './json-file.ts'

type UnknownTrust = 'unknown' | 'windows-system-settings'
type Trust = 'trusted' | 'untrusted' | UnknownTrust
type Rule = 'TRUST_FOLDER' | 'TRUST_PARENT' | 'DO_NOT_TRUST'
type TrustLayer = Readonly<Record<string, unknown>> | UnknownTrust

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
    const enabled = geminiFolderTrustEnabled(trustLayers(root, home, env), env)

    if (typeof enabled !== 'boolean') return enabled
    if (!enabled) return 'trusted'

    const state =
      env.SANDBOX === 'sandbox-exec'
        ? join(home, '.cache', '.gemini')
        : join(home, '.gemini')

    const file = resolve(
      root,
      env.GEMINI_CLI_TRUSTED_FOLDERS_PATH || join(state, 'trustedFolders.json'),
    )

    const config = readJsonFile(
      physicalPath(file),
      'json-comments-no-trailing-commas',
    )

    if (config === undefined) return 'untrusted'
    if (!record(config)) return 'unknown'

    return trustForFolder(root, config)
  } catch {
    // An unsafe or unreadable trust source cannot authorize a default write.
    return 'unknown'
  }
}

function* trustLayers(
  root: string,
  home: string,
  env: NodeJS.ProcessEnv,
): Generator<TrustLayer> {
  const { systemSettings, systemDefaults } = geminiSystemPaths(root, env)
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
      if (process.platform === 'win32') {
        yield 'windows-system-settings'

        return
      }

      if (!secureGeminiSystemFile(file)) continue
    }

    const config = readJsonFile(
      physicalPath(file),
      'json-comments-no-trailing-commas',
    )

    if (config === undefined) continue

    if (!record(config)) {
      yield 'unknown'

      return
    }

    yield config
  }
}

export function geminiFolderTrustEnabled(
  layers: Iterable<TrustLayer>,
  env: NodeJS.ProcessEnv,
): boolean | UnknownTrust {
  for (const layer of layers) {
    if (typeof layer === 'string') return layer
    if (!Object.hasOwn(layer, 'security')) continue

    // A non-object replaces the lower layer's entire subtree in Gemini.
    if (!record(layer.security)) return true
    if (!Object.hasOwn(layer.security, 'folderTrust')) continue

    const trust = layer.security.folderTrust

    if (!record(trust)) return true
    if (!Object.hasOwn(trust, 'enabled')) continue

    const { enabled } = trust

    // Gemini expands and coerces strings before testing the highest setting.
    if (typeof enabled === 'string') {
      const expanded = expandGeminiSetting(enabled, env)

      return expanded !== '' && expanded.toLowerCase() !== 'false'
    }

    return Boolean(enabled ?? true)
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
