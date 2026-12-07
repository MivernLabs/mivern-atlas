import {
  commandWord,
  portablePath,
  powerShellString,
  shellWord,
} from '../../files/index.ts'
import { escapeHidden } from '../../guidance/index.ts'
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

type ToggleLocation = Pick<StaleSection, 'pack' | 'folder' | 'entry'>

export function enableCommand(
  context: ProjectContext,
  stale: ToggleLocation,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return toggleCommand(context, 'enable', stale, platform)
}

export function disableCommand(
  context: ProjectContext,
  section: ToggleLocation,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return toggleCommand(context, 'disable', section, platform)
}

function toggleCommand(
  context: ProjectContext,
  action: 'enable' | 'disable',
  { pack, folder, entry }: ToggleLocation,
  platform: NodeJS.Platform,
): string | undefined {
  const heading = typeof entry === 'string' ? entry : entry.heading
  const occurrence = typeof entry === 'string' ? undefined : entry.occurrence
  const home = context.scope === 'user' ? context.homeOverride : undefined
  const leadingDash = heading.startsWith('-')

  const word = leadingDash
    ? dashedHeadingWord(heading, platform)
    : toggleWord(heading, platform)

  const packWord = toggleWord(pack, platform)

  if (word === undefined || packWord === undefined) return undefined

  const pathWord =
    folder === undefined ? undefined : toggleWord(folder, platform)

  const homeWord =
    home === undefined ? undefined : toggleWord(portablePath(home), platform)

  if (folder !== undefined && pathWord === undefined) return undefined
  if (home !== undefined && homeWord === undefined) return undefined

  return [
    `atlas rules ${action}`,
    packWord,
    occurrence === undefined ? undefined : `--occurrence ${occurrence}`,
    pathWord === undefined ? undefined : `--path=${pathWord}`,
    context.scope === 'user' ? '--scope user' : undefined,
    homeWord === undefined ? undefined : `--home=${homeWord}`,
    leadingDash ? '"--"' : undefined,
    word,
  ]
    .filter((part) => part !== undefined)
    .join(' ')
}

export function staleSectionFix(
  context: ProjectContext,
  stale: ToggleLocation,
  platform: NodeJS.Platform = process.platform,
): OutputPart[] {
  const command = enableCommand(context, stale, platform)

  if (command !== undefined) return [mark('command', command)]

  const location = manifestLocation(context)

  const path =
    context.scope !== 'user' || context.homeOverride === undefined
      ? location.label
      : portablePath(location.path)

  const reason =
    platform === 'win32'
      ? 'Atlas prints no command for a value with a hidden or control character.'
      : 'Atlas prints no command for a value with a NUL character or a trailing line break.'

  const shownPath = escapeHidden(path).replace(
    /[\x00-\x1f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

  return [
    reason,
    ' Remove the disabled entry from ',
    mark('path', shownPath),
    '.',
  ]
}

function toggleWord(
  value: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== 'win32') return posixWord(value)
  if (escapeHidden(value) !== value) return undefined

  return commandWord(value, platform)
}

// Double quotes work in cmd as well as PowerShell and POSIX shells when the
// heading has no characters those shells expand or escape inside quotes.
function dashedHeadingWord(
  heading: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (/^[\w .:/@=+-]+$/.test(heading)) return `"${heading}"`

  if (platform !== 'win32') return posixWord(heading)
  if (toggleWord(heading, platform) === undefined) return undefined

  // PowerShell reads an unquoted -name:value word as a parameter in a wrapper,
  // so quote other dashed headings as literal strings.
  return powerShellString(heading)
}

// Use POSIX printf for hidden characters so the command stays on one line.
// Command substitution strips trailing newlines, so those entries need a manual edit.
function posixWord(value: string): string | undefined {
  if (value.includes('\0') || value.endsWith('\n')) return undefined

  if (escapeHidden(value) === value)
    return value === '' ? "''" : shellWord(value)

  const bytes = [...Buffer.from(value)]
    .map((byte) => `\\${byte.toString(8).padStart(3, '0')}`)
    .join('')

  return `"$(printf '${bytes}')"`
}

// A pack whose kept text would render differently without its disabled
// sections. Atlas renders it whole.
export function unsafeRemovalProblem(
  pack: string,
  version: string,
  openBlock: boolean,
): OutputPart[] {
  return [
    'Atlas could not remove the disabled sections of ',
    mark('pack', `${pack}@${version}`),
    openBlock
      ? ' because an unclosed Markdown block, such as a code fence or HTML comment, prevents Atlas from checking the kept sections. Atlas renders the whole pack.'
      : ' without changing the sections it keeps, so it renders the whole pack.',
  ]
}

export function unsafeRemovals(
  group: ToggleGroup,
): { name: string; openBlock: boolean }[] {
  return Object.entries(group.toggles).flatMap(([name, { removal }]) =>
    removal !== undefined && !removal.safe
      ? [{ name, openBlock: removal.openBlock }]
      : [],
  )
}

export function toggleWarnings(
  context: ProjectContext,
  groups: readonly ToggleGroup[],
  stale: readonly StaleSection[],
): OutputLine[] {
  return [
    ...groups.flatMap((group) =>
      unsafeRemovals(group).map(({ name, openBlock }) =>
        toned('warning', [
          ...where(group.folder),
          ...unsafeRemovalProblem(
            name,
            group.packs[name]!.pack.version,
            openBlock,
          ),
        ]),
      ),
    ),
    ...stale.map((entry) =>
      toggleWarning(context, entry, staleSectionProblem(context, entry)),
    ),
  ]
}

export function toggleWarning(
  context: ProjectContext,
  toggle: ToggleLocation,
  problem: readonly OutputPart[],
): OutputLine {
  return toned('warning', [
    ...where(toggle.folder),
    ...problem,
    ' ',
    ...staleSectionFix(context, toggle),
  ])
}

function where(folder: string | undefined): OutputPart[] {
  return folder === undefined ? [] : [mark('path', escapeHidden(folder)), ': ']
}
