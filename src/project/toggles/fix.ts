import { portablePath } from '../../files/index.ts'
import { quoteHeading } from '../../guidance/index.ts'
import {
  mark,
  toned,
  type OutputLine,
  type OutputPart,
} from '../../output/index.ts'
import { type ProjectContext } from '../context.ts'
import { manifestLocation } from '../manifest-file.ts'
import { staleSectionProblem, type StaleSection } from './stale.ts'
import { type ToggleGroup } from './groups.ts'

// The step that drops a stale entry: remove it from the disabled list of its
// root, scope or profile. A profile under --home names the real path, since
// ~ would name the default home.
export function staleSectionFix(
  context: ProjectContext,
  stale: StaleSection,
): OutputPart[] {
  const location = manifestLocation(context)
  const list = `disabled[${quoteHeading(stale.pack)}]`

  const field =
    stale.folder === undefined
      ? list
      : `scopes[${quoteHeading(stale.folder)}].${list}`

  const manifest =
    context.scope === 'user' && context.homeOverride !== undefined
      ? portablePath(location.path)
      : location.label

  return [`Remove the entry from ${field} in `, mark('path', manifest), '.']
}

// A pack whose kept text would render differently without its disabled
// sections. Atlas renders it whole.
export function unsafeRemovalProblem(pack: string, version: string) {
  return [
    'Atlas could not remove the disabled sections of ',
    mark('pack', `${pack}@${version}`),
    ' without changing the sections it keeps, so it renders the whole pack.',
  ]
}

export function unsafeRemovals(group: ToggleGroup): string[] {
  return Object.entries(group.toggles).flatMap(([name, { removal }]) =>
    removal !== undefined && !removal.safe ? [name] : [],
  )
}

export function toggleWarnings(
  context: ProjectContext,
  groups: readonly ToggleGroup[],
  stale: readonly StaleSection[],
): OutputLine[] {
  const where = (folder: string | undefined) =>
    folder === undefined ? [] : [mark('path', folder), ': ']

  return [
    ...groups.flatMap((group) =>
      unsafeRemovals(group).map((name) =>
        toned('warning', [
          ...where(group.folder),
          ...unsafeRemovalProblem(name, group.packs[name]!.pack.version),
        ]),
      ),
    ),
    ...stale.map((entry) =>
      toned('warning', [
        ...where(entry.folder),
        ...staleSectionProblem(entry),
        ' ',
        ...staleSectionFix(context, entry),
      ]),
    ),
  ]
}
