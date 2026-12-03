import { type PathValue, displayPath } from '../../files/index.ts'
import { type SkillScope } from './records.ts'

export function skillStateLabel(
  root: PathValue,
  scope: SkillScope,
  path: string,
): string {
  return displayPath(root, path, scope === 'user' ? '~/' : '')
}
