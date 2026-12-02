import { guidanceLimits } from '../hosts/index.ts'
import { AtlasError } from '../errors/index.ts'
import { readBytes } from '../files/index.ts'
import { mark } from '../output/index.ts'
import {
  guidancePlan,
  renderGuidanceContent,
  renderedSections,
  packToggles,
  type GuidanceTarget,
} from '../guidance/index.ts'
import {
  CachedPackMissing,
  type Manifest,
  type Selection,
} from '../manifest/index.ts'
import { type ProjectContext, scopeFlags } from './context.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { resolvePacks } from './selection.ts'
import {
  scopeTarget,
  unknownScopeError,
  validateScopeSpelling,
} from './scopes/index.ts'
import { hostDestination, targetHosts, targets } from './host-targets.ts'
import { hasDirectory, missingAtlasError } from './write-lock.ts'
import { legacyGuidance } from './legacy-guidance.ts'
import {
  codexGuidanceChain,
  type GuidanceFileSize,
  totalGuidanceBytes,
} from './guidance-budgets.ts'

type RuleItem = { kind: 'rule'; name: string; version: null; bytes: number }

type PackItem = {
  kind: 'pack'
  name: string
  version: string
  bytes: number
  overheadBytes: number
  sections: {
    heading: string
    occurrence?: number
    bytes: number
    enabled: boolean
  }[]
}

export type GuidanceBudget = {
  host: keyof typeof guidanceLimits
  limit: number
  bytes: number
  files: GuidanceFileSize[]
}

export type GuidanceRules = {
  file: {
    path: string | null
    bytes: number
    managedBytes: number
    overheadBytes: number
  }
  budgets: GuidanceBudget[]
  items: (RuleItem | PackItem)[]
}

export async function listRules(
  context: ProjectContext,
  folder?: string,
): Promise<GuidanceRules> {
  const initialized = hasDirectory(context)

  if (!initialized && context.scope === 'project')
    throw missingAtlasError(context)

  const manifest = readManifest(context, manifestLocation(context))
  const folders = Object.keys(manifest.scopes ?? {})

  if (folder !== undefined) {
    validateScopeSpelling(folder, folders)

    if (!folders.includes(folder)) throw unknownScopeError(folder, folders)
  }

  const lock = readLock(context)

  const scoped =
    folder === undefined ? undefined : scopeTarget(context, folder, undefined)

  const packs = await resolveRulePacks(context, manifest, { lock, folder })

  return describeRules(context, manifest, packs, scoped)
}

export function resolveRulePacks(
  context: ProjectContext,
  manifest: Manifest,
  options: Parameters<typeof resolvePacks>[2],
): Promise<Record<string, Selection>> {
  return resolvePacks(context, manifest, { ...options, offline: true }).catch(
    (error: unknown): never => {
      if (!(error instanceof CachedPackMissing)) throw error

      const flags = scopeFlags(context)

      const next =
        flags === undefined
          ? [
              'Run ',
              mark('command', 'atlas sync'),
              ' online with the same scope and home options.',
            ]
          : ['Run ', mark('command', `atlas sync${flags}`), ' online first.']

      throw new AtlasError(
        'rules-uncached-pack',
        `Atlas has no verified cached copy of "${error.pack}".`,
        {
          next: [next],
        },
      )
    },
  )
}

export function describeRules(
  context: ProjectContext,
  manifest: Manifest,
  packs: Record<string, Selection>,
  scoped?: GuidanceTarget,
): GuidanceRules {
  const folders = Object.keys(manifest.scopes ?? {})
  const folder = scoped?.folder

  const disabled =
    folder === undefined
      ? manifest.disabled
      : manifest.scopes?.[folder]?.disabled

  // The view lists every section, so it parses each pack once.
  const toggles = Object.fromEntries(
    Object.entries(packs).map(([name, { pack }]) => [
      name,
      packToggles(pack.markdown, disabled?.[name] ?? []),
    ]),
  )

  const content = renderGuidanceContent(context.root, packs, context.scope, {
    folder,
    folders: folder === undefined ? folders : undefined,
    nestedScopes: folders,
    toggles,
  })

  const hosts = targetHosts(context, manifest)

  const files = scoped
    ? [{ ...scoped, section: content.section }]
    : targets(context, hosts, content.section).filter(
        ({ section }) => section === content.section,
      )

  const migrating =
    context.scope === 'project' &&
    folder === undefined &&
    Boolean(legacyGuidance(context))

  const primary = files[0]
  const planned = primary && projectFileSize(context, primary, migrating)
  const newline = planned?.newline ?? '\n'

  const length = (value: string) =>
    Buffer.byteLength(value.replaceAll('\n', newline))

  const managedBytes = length(content.section)

  const items = content.items.map((item): RuleItem | PackItem => {
    const bytes = length('\n\n' + item.text)

    if (item.kind === 'rule')
      return { kind: 'rule', name: item.name, version: null, bytes }

    // A disabled section shows the bytes it would add. Totals and budgets
    // count only rendered bytes.
    const sections = renderedSections(toggles[item.name]!).sections.map(
      ({ heading, occurrence, text, enabled }) => ({
        heading,
        ...(occurrence === undefined ? {} : { occurrence }),
        bytes: length(text),
        enabled,
      }),
    )

    return {
      kind: 'pack',
      name: item.name,
      version: item.version,
      bytes,
      overheadBytes:
        bytes - totalGuidanceBytes(sections.filter(({ enabled }) => enabled)),
      sections,
    }
  })

  const file = {
    path: primary?.file ?? null,
    bytes: planned?.bytes ?? managedBytes,
    managedBytes,
    overheadBytes: managedBytes - totalGuidanceBytes(items),
  }

  const budgets: GuidanceBudget[] = []

  if (context.scope === 'project' && primary && planned) {
    const size = { path: primary.file, bytes: planned.bytes }

    budgets.push(
      budget('codex', codexGuidanceChain(context, folder, size)),
      budget('antigravity', [size]),
    )
  }

  // A project already has its Antigravity budget above. A personal profile
  // has one only when it targets Antigravity.
  const antigravity =
    context.scope === 'user'
      ? hosts.find(({ id }) => id === 'antigravity')
      : undefined

  if (antigravity) {
    const [target] = targets(context, [antigravity], content.section)

    if (target) {
      const size =
        target.path === primary?.path && planned
          ? planned
          : projectFileSize(context, target)

      budgets.push(
        budget('antigravity', [{ path: target.file, bytes: size.bytes }]),
      )
    }
  }

  return { file, budgets, items }
}

function projectFileSize(
  context: ProjectContext,
  target: GuidanceTarget,
  migrating = false,
): { bytes: number; newline: string } {
  const file = readBytes(hostDestination(context, target.path, target.boundary))

  const { value, newline } = guidancePlan(
    target,
    file,
    { scope: context.scope, flags: scopeFlags(context) },
    migrating,
  )

  return { bytes: (value ?? file)?.length ?? 0, newline }
}

function budget(
  host: GuidanceBudget['host'],
  files: GuidanceFileSize[],
): GuidanceBudget {
  return {
    host,
    limit: guidanceLimits[host],
    bytes: totalGuidanceBytes(files),
    files,
  }
}
