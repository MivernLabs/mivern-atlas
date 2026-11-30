import { type ProjectContext } from '../context.ts'
import {
  staleSectionFix,
  staleSectionProblem,
  staleSections,
  type ToggleGroup,
} from '../toggles/index.ts'
import { type Diagnostic, diagnostic } from './diagnostic.ts'

// One check for the root, each resolved scope and the profile that disable
// sections. A stale entry warns: Atlas renders its sections, so the guidance
// stays complete.
export function checkDisabledSections(
  context: ProjectContext,
  label: string,
  groups: readonly ToggleGroup[],
): Diagnostic[] {
  return groups.flatMap((group) => {
    if (Object.keys(group.toggles).length === 0) return []

    const file = group.folder ?? label
    const stale = staleSections(group)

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
        staleSectionFix(context, entry),
      ),
    )
  })
}
