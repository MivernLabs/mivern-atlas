import { join } from 'node:path'
import { mark } from '../../output/index.ts'
import { type ProjectContext, label } from '../context.ts'
import { errorMessage } from '../../errors/index.ts'
import { type Selection, type Manifest } from '../../manifest/index.ts'
import { type GuidanceTarget, renderGuidance } from '../../guidance/index.ts'
import { scopeTarget, findScopedSections } from '../scopes/index.ts'
import { activeCodexInstructions } from '../../hosts/index.ts'
import { lineBreakReason, readBytes, shellWord } from '../../files/index.ts'
import { hostDestination } from '../host-targets.ts'
import { type Diagnostic, diagnostic } from './diagnostic.ts'
import { checkTarget, checkClaude } from './guidance.ts'

export function checkScope(
  context: ProjectContext,
  folder: string,
  packs: Record<string, Selection> | undefined,
  nestedScopes: string[],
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
      nestedScopes,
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

  // Codex reads at most one active file at each level of the chain.
  const chain: string[] = []
  let directory = context.root
  let bytes = 0

  for (const component of ['', ...folder.split('/')]) {
    directory = join(directory, component)
    const path = activeCodexInstructions(directory)
    const entry = readBytes(hostDestination(context, path))

    if (!entry?.length) continue

    bytes += entry.length
    chain.push(label(context, path))
  }

  if (bytes > 32768 && chain.length > 0) {
    diagnostics.push(
      diagnostic(
        'warn',
        target.file,
        `Codex guidance chain (${chain.join(' + ')}) is ${bytes} bytes and exceeds the 32,768-byte default budget.`,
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
  context: ProjectContext,
  folders: string[],
): Diagnostic[] {
  return findScopedSections(context)
    .filter(({ folder }) => !folders.includes(folder))
    .map(({ folder, file }) => {
      const word = shellWord(folder)

      return diagnostic('fail', file, [
        'Managed guidance remains for scope "',
        mark('path', folder),
        '", which atlas.json no longer selects. ',
        ...(word === undefined
          ? [lineBreakReason]
          : [
              'Run ',
              mark('command', `atlas scope remove ${word}`),
              ' to delete it.',
            ]),
      ])
    })
}
