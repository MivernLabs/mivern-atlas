import {
  type Manifest,
  type PackGroups,
  type Selection,
} from '../../manifest/index.ts'
import { type ProjectContext } from '../context.ts'
import {
  staleSectionAction,
  staleSectionProblem,
  staleSections,
} from '../stale-sections.ts'
import { type Diagnostic, diagnostic } from './diagnostic.ts'

// One check for the root and each resolved scope that disables sections.
// A stale entry warns: Atlas renders its section, so the guidance stays
// complete.
export function checkDisabledSections(
  context: ProjectContext,
  manifest: Manifest,
  resolved: PackGroups<Selection>,
  label: string,
): Diagnostic[] {
  const groups = [
    {
      file: label,
      folder: undefined,
      packs: resolved.packs,
      disabled: manifest.disabled,
    },
    ...Object.entries(resolved.scopes ?? {}).map(([folder, { packs }]) => ({
      file: folder,
      folder,
      packs,
      disabled: manifest.scopes?.[folder]?.disabled,
    })),
  ]

  return groups.flatMap(({ file, folder, packs, disabled }) => {
    if (disabled === undefined) return []

    const stale = staleSections(packs, disabled, folder)

    if (stale.length === 0)
      return [
        diagnostic(
          'ok',
          file,
          'Disabled sections resolve in the pinned packs.',
        ),
      ]

    return stale.map((entry) =>
      diagnostic(
        'warn',
        file,
        staleSectionProblem(entry),
        staleSectionAction(context, entry),
      ),
    )
  })
}
