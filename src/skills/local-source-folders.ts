import { type PathValue } from '../files/index.ts'
import { locateSource, sourceFolder } from './sources.ts'
import { type SkillScope, SkillState } from './state/index.ts'

export function localSourceFolders(
  root: PathValue,
  scope: SkillScope,
): string[] {
  const { pins } = new SkillState(root, scope).read()

  const locate = (route: string) =>
    locateSource(root.resolved, root, scope === 'user', route)

  return Object.values(pins).flatMap(({ source }) => {
    const folder = sourceFolder(source, locate)

    return folder === undefined ? [] : [folder]
  })
}
