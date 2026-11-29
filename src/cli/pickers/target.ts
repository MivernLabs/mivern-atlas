import { type Scope } from '../../hosts/index.ts'

export function pickerTarget(scope: Scope, folder: string | undefined): string {
  if (folder !== undefined) return `scope ${folder}`

  return scope === 'user' ? 'the personal profile' : 'the project'
}
