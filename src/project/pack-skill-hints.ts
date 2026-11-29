import { basename } from 'node:path'
import { bundledSkills } from '../catalog/index.ts'
import { shellWord } from '../files/index.ts'
import {
  isSplitSource,
  type Manifest,
  type Selection,
} from '../manifest/index.ts'
import { mark, type OutputLine } from '../output/index.ts'
import { scopeFlags, type ProjectContext } from './context.ts'

export function packSkillHints(
  context: ProjectContext,
  {
    selected,
    sources,
    folder,
  }: {
    selected: Selection
    sources: Manifest['sources']
    folder: string | undefined
  },
): OutputLine[] {
  const { name, version } = selected.pack
  const bundled = selected.lock.source === 'atlas'
  const flags = scopeFlags(context)

  // Personal sourced skills use the profile catalog when run from the home.
  if (
    flags === undefined ||
    (!bundled && context.scope === 'user' && context.root !== context.cwd)
  )
    return []

  const alias = name.split('/')[0]!

  if (!bundled && isSplitSource(sources?.[alias])) return []

  const paths = bundled
    ? bundledSkills
        .filter((skill) => skill.pack === name && skill.version === version)
        .map(({ path }) => path)
    : (selected.skillPaths ?? [])

  const names = paths.map((path) => basename(path))
  const pack = folder === undefined ? name : `${name}@${version}`

  return names.flatMap<OutputLine>((skill, index) => {
    if (names.indexOf(skill) !== index || names.lastIndexOf(skill) !== index)
      return []

    const word = shellWord(skill)

    if (word === undefined) return []

    const selector = names.length > 1 ? ` --name ${word}` : ''

    return [
      [
        '  ',
        mark('pack', name),
        mark('hint', ' includes the '),
        mark('skill', skill),
        mark('hint', ' skill. Run '),
        mark('command', `atlas skill add ${pack}${selector}${flags}`),
        mark('hint', ' to install it.'),
      ],
    ]
  })
}
