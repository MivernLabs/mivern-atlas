import { type GithubSource } from '../../github/index.ts'
import { mark, toned, type RunWithProgress } from '../../output/index.ts'
import {
  listPacks,
  requireAtlasState,
  requirePackManifest,
  type CatalogPack,
  type ProjectContext,
} from '../../project/index.ts'
import {
  canPrompt,
  createStyle,
  pick,
  pickerGroup,
  pickerRow,
  terminalSymbols,
  type PickerConfig,
  type Style,
} from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'
import { usageError } from '../usage.ts'
import { pickerTarget } from './target.ts'

export async function choosePacksToAdd(
  { command, values }: Invocation,
  project: ProjectContext,
  progress: RunWithProgress,
  signal: AbortSignal,
): Promise<string[] | undefined> {
  if (values.json)
    return usageError('atlas add cannot be combined with --json.', command, {
      next: [
        [
          'Run ',
          mark('command', 'atlas packs --json'),
          ' to list packs as JSON.',
        ],
      ],
    })

  if (!canPrompt({ noInput: values['no-input'] }))
    return usageError(
      'atlas add without pack names needs an interactive terminal.',
      command,
      {
        next: [
          [
            'Run ',
            mark('command', 'atlas add <pack>...'),
            ' to select packs or ',
            mark('command', 'atlas packs'),
            ' to list them.',
          ],
        ],
      },
    )

  requireAtlasState(project)
  requirePackManifest(project)

  const folder = values.path

  const { packs, sources, warnings } = await progress((onProgress) =>
    listPacks(
      { ...project, onProgress },
      { folder, offline: false, cache: 'read-only' },
    ),
  )

  writeStatusLines(warnings)

  if (packs.every(({ selected }) => selected)) {
    writeStatusLines([
      toned('info', 'All available packs are already selected.'),
    ])

    return
  }

  const title = `Choose packs to add to ${pickerTarget(project.scope, folder)}`
  const style = createStyle(process.stderr)

  const answer = await pick(addPicker(title, packs, sources, style), {
    signal,
  })

  signal.throwIfAborted()

  // Inquirer returns checked rows even when it disables them.
  const alreadySelected = new Set(
    packs.filter(({ selected }) => selected).map(({ name }) => name),
  )

  const chosen = answer.filter((name) => !alreadySelected.has(name))

  if (chosen.length === 0) writeStatusLines([toned('info', 'No packs added.')])

  return chosen
}

export function addPicker(
  message: string,
  packs: readonly CatalogPack[],
  sources: ReadonlyMap<string, string | GithubSource>,
  style: Style,
): PickerConfig<string> {
  const { info } = terminalSymbols()

  const groups = Map.groupBy(packs, ({ name }) =>
    name.includes('/') ? name.split('/')[0]! : '',
  )

  const choices: PickerConfig<string>['choices'][number][] = []

  const nameWidth = packs.reduce(
    (width, { name }) => Math.max(width, Bun.stringWidth(name)),
    0,
  )

  const versionWidth = packs.reduce(
    (width, { version }) => Math.max(width, version.length),
    0,
  )

  for (const [alias, route] of [['', ''], ...sources] as const) {
    const group = groups.get(alias)

    if (!group) continue

    const title =
      alias === '' ? 'Bundled' : `${alias} ${info} ${sourceLocation(route)}`

    choices.push(pickerGroup(title))

    for (const { description, name, selected, version } of group) {
      const label =
        style.pack(name) +
        ' '.repeat(nameWidth - Bun.stringWidth(name) + 2) +
        version

      const detail =
        description === null
          ? ''
          : ' '.repeat(versionWidth - version.length + 2) +
            style.hint(description)

      const row = pickerRow(label, detail, {
        suffix: selected ? ' (selected)' : '',
        name: style.pack(name),
        version,
      })

      choices.push({
        value: name,
        name: row,
        ...(description === null ? {} : { description: `  ${description}` }),
        checked: selected,
        ...(selected ? { disabled: '(selected)' } : {}),
      })
    }
  }

  return { message, action: 'add', choices }
}

function sourceLocation(route: string | GithubSource): string {
  if (typeof route === 'string') return route

  const repo = route.repo.replace(/^https:\/\/github\.com\//, '')

  return `github.com/${repo}${route.path ? `/${route.path}` : ''}`
}
