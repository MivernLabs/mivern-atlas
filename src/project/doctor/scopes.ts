import { join } from 'node:path'
import { guidanceLimits } from '../../hosts/index.ts'
import { mark } from '../../output/index.ts'
import { type ProjectContext, scopeRemoveCommand } from '../context.ts'
import { errorMessage } from '../../errors/index.ts'
import { type Selection, type Manifest } from '../../manifest/index.ts'
import {
  type GuidanceTarget,
  type PackToggles,
  renderGuidance,
} from '../../guidance/index.ts'
import { scopeTarget } from '../scopes/index.ts'
import { unprintablePathReason } from '../../files/index.ts'
import { codexGuidanceChain, totalGuidanceBytes } from '../guidance-budgets.ts'
import { type Diagnostic, diagnostic } from './diagnostic.ts'
import { checkTarget, checkClaude } from './guidance.ts'

export function checkScope(
  context: ProjectContext,
  folder: string,
  packs: Record<string, Selection> | undefined,
  options: {
    nestedScopes: string[]
    toggles: Record<string, PackToggles> | undefined
  },
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  let target: GuidanceTarget

  try {
    target = scopeTarget(context, folder, undefined)
  } catch (error) {
    return [diagnostic('fail', folder, errorMessage(error))]
  }

  let checkSection = false

  try {
    target.section = renderGuidance(context.root, packs ?? {}, 'project', {
      folder,
      ...options,
    })

    checkSection = packs !== undefined
  } catch (error) {
    diagnostics.push(
      diagnostic('fail', `.atlas/scopes/${folder}`, errorMessage(error)),
    )
  }

  diagnostics.push(
    ...checkTarget(context, target, checkSection),
    checkClaude(context, join(context.root, folder)),
  )

  const chain = codexGuidanceChain(context, folder)
  const bytes = totalGuidanceBytes(chain)

  if (bytes > guidanceLimits.codex) {
    diagnostics.push(
      diagnostic(
        'warn',
        target.file,
        `Codex guidance chain (${chain.map(({ path }) => path).join(' + ')}) is ${bytes} bytes and exceeds the ${guidanceLimits.codex.toLocaleString('en-US')}-byte default budget.`,
      ),
    )
  }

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
        if (
          folder.toLowerCase().startsWith(ancestor.toLowerCase() + '/') &&
          Object.hasOwn(group.packs, name)
        ) {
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
