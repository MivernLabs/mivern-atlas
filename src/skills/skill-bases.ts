import { join } from 'node:path'
import { type PathValue } from '../files/index.ts'
import { legacyCodexSkillDirs, copilotHome } from '../hosts/index.ts'
import { type SkillHost, type SkillScope } from './state/index.ts'
import { requestedBases } from './routes.ts'

// The host skill folders doctor scans for staging folders and leftover
// copies, with the legacy Codex and Copilot folders of a personal scope.
export function skillBases(
  root: PathValue,
  scope: SkillScope,
  selected: readonly SkillHost[],
  home: string | undefined,
): string[] {
  return [
    ...requestedBases(root, scope),
    ...(scope === 'user' && selected.includes('codex')
      ? legacyCodexSkillDirs(root.written, home)
      : []),
    ...(scope === 'user' && selected.includes('copilot')
      ? [join(copilotHome(root.written, home), 'skills')]
      : []),
  ]
}
