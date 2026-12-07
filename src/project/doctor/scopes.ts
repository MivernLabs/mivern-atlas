import { join } from 'node:path'
import { type Diagnostic, diagnostic, mark } from '../../output/index.ts'
import { type ProjectContext, scopeRemoveCommand } from '../context.ts'
import { errorMessage, isProgrammingError } from '../../errors/index.ts'
import {
  type Manifest,
  type PackGroups,
  type Selection,
} from '../../manifest/index.ts'
import { type Lockfile } from '../../lock/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import { resolvePacks } from '../selection.ts'
import { type ToggleGroup, toggleGroup } from '../toggles/index.ts'
import {
  type GuidanceTarget,
  type PackToggles,
  renderGuidance,
} from '../../guidance/index.ts'
import { scopeTarget } from '../scopes/index.ts'
import { unprintablePathReason } from '../../files/index.ts'
import { type guidanceTargetCheck, checkClaude } from './guidance.ts'
import { type SyncStops } from './sync-stops.ts'
import { doctorMessage } from './sync-gate.ts'

// Resolves each scope's packs after the root packs, as sync does, and checks
// each scope's guidance. checkRules already reported the scopes in
// failedRules.
export async function checkScopes(
  context: ProjectContext,
  manifest: Manifest,
  options: {
    lock: Lockfile | undefined
    failedRules: ReadonlySet<string>
    stops: SyncStops
    targetCheck: ReturnType<typeof guidanceTargetCheck>
  },
): Promise<{
  diagnostics: Diagnostic[]
  scoped: NonNullable<PackGroups<Selection>['scopes']>
  groups: ToggleGroup[]
}> {
  const { lock, failedRules, stops, targetCheck } = options
  const diagnostics: Diagnostic[] = []

  const scoped: NonNullable<PackGroups<Selection>['scopes']> =
    Object.create(null)

  const groups: ToggleGroup[] = []
  const folders = Object.keys(manifest.scopes ?? {})

  for (const folder of folders) {
    let packs: Record<string, Selection> | undefined
    let group: ToggleGroup | undefined

    try {
      packs = await resolvePacks(context, manifest, {
        lock,
        folder,
        offline: true,
      })

      checkGithubInterrupt()

      scoped[folder] = { packs }
      group = toggleGroup(packs, manifest.scopes?.[folder]?.disabled, folder)
      groups.push(group)
    } catch (error) {
      checkGithubInterrupt()

      if (isProgrammingError(error)) throw error

      const message = doctorMessage(error)
      stops.stop('guidance-inputs', folder, message)
      diagnostics.push(diagnostic('fail', folder, message))
    }

    try {
      diagnostics.push(
        ...checkScope(context, folder, packs, {
          nestedScopes: folders,
          toggles: group?.toggles,
          rulesFailed: failedRules.has(folder),
          stops,
          targetCheck,
        }),
      )
    } catch (error) {
      checkGithubInterrupt()

      if (isProgrammingError(error)) throw error

      const message = doctorMessage(error)
      stops.stop('guidance-targets', folder, message)
      diagnostics.push(diagnostic('fail', folder, message))
    }
  }

  return { diagnostics, scoped, groups }
}

export function checkScope(
  context: ProjectContext,
  folder: string,
  packs: Record<string, Selection> | undefined,
  options: {
    nestedScopes: string[]
    toggles: Record<string, PackToggles> | undefined
    rulesFailed: boolean
    stops: SyncStops
    targetCheck: ReturnType<typeof guidanceTargetCheck>
  },
): Diagnostic[] {
  const { stops, rulesFailed, targetCheck, ...renderOptions } = options
  const diagnostics: Diagnostic[] = []
  let target: GuidanceTarget

  try {
    target = scopeTarget(context, folder, undefined)
  } catch (error) {
    if (isProgrammingError(error)) throw error

    const message = errorMessage(error)
    stops.stop('guidance-targets', folder, message)

    return [diagnostic('fail', folder, message)]
  }

  let checkSection = false

  try {
    // Rendering reads the scope's rules again.
    if (!rulesFailed) {
      target.section = renderGuidance(context.root, packs ?? {}, 'project', {
        folder,
        ...renderOptions,
      })

      checkSection = packs !== undefined
    }
  } catch (error) {
    const file = `.atlas/scopes/${folder}`

    if (isProgrammingError(error)) throw error

    const message = errorMessage(error)
    stops.stop('guidance-targets', file, message)
    diagnostics.push(diagnostic('fail', file, message))
  }

  diagnostics.push(
    ...targetCheck(target, checkSection),
    checkClaude(context, join(context.root, folder)),
  )

  return diagnostics
}

export function checkPackOverlap(manifest: Manifest): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const scopes = Object.entries(manifest.scopes ?? {})

  for (const [folder, { packs }] of scopes) {
    for (const name of Object.keys(packs)) {
      if (Object.hasOwn(manifest.packs, name)) {
        diagnostics.push(
          diagnostic('warn', folder, [
            'Pack ',
            mark('pack', name),
            ' is selected at the root and in scope ',
            mark('path', folder),
            '. Root packs already apply everywhere.',
          ]),
        )
      }

      for (const [ancestor, group] of scopes) {
        const repeatsAncestorPack =
          folder.toLowerCase().startsWith(ancestor.toLowerCase() + '/') &&
          Object.hasOwn(group.packs, name)

        if (repeatsAncestorPack) {
          diagnostics.push(
            diagnostic('warn', folder, [
              'Pack ',
              mark('pack', name),
              ' is selected in nested scopes ',
              mark('path', ancestor),
              ' and ',
              mark('path', folder),
              '.',
            ]),
          )
        }
      }
    }
  }

  return diagnostics
}

// A scoped section that a scope left after it was removed from atlas.json.
export function checkRemovedScopes(
  sections: readonly { folder: string; file: string }[],
  folders: string[],
  platform: NodeJS.Platform = process.platform,
): Diagnostic[] {
  return sections
    .filter(({ folder }) => !folders.includes(folder))
    .map(({ folder, file }) => {
      const command = scopeRemoveCommand(folder, platform)

      return diagnostic('fail', file, [
        'Managed guidance remains for scope "',
        mark('path', folder),
        '", which atlas.json no longer selects. ',
        ...(command === undefined
          ? [unprintablePathReason(platform)]
          : ['Run ', mark('command', command), ' to delete it.']),
      ])
    })
}
