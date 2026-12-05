import { type PathValue } from '../files/index.ts'
import { locateSource, sourceFolder } from './sources.ts'
import { type SkillScope, SkillState } from './state/index.ts'

export function localSourceFolders(
  root: PathValue,
  scope: SkillScope,
): { folder: string; pinnedFiles: () => string[] }[] {
  const ledger = new SkillState(root, scope)
  const { pins } = ledger.read()

  const locate = (route: string) =>
    locateSource(root.resolved, root, scope === 'user', route)

  return Object.values(pins).flatMap((pin) => {
    const folder = sourceFolder(pin.source, locate)

    if (folder === undefined) return []

    return [
      {
        folder,
        pinnedFiles: () =>
          ledger.cached(pin)?.files.map(({ path }) => path) ?? [],
      },
    ]
  })
}
