import { type PathValue } from '../../files/index.ts'
import { recordRoute } from '../routes.ts'
import { type InstallPath } from '../state/index.ts'
import { type InstallItem } from './plan.ts'

export function installRecord(
  root: PathValue,
  item: InstallItem,
  copy: { sha256: string; revision?: string | undefined },
  identity: string | undefined,
): InstallPath {
  return {
    ...recordRoute(root, item),
    identity,
    adopted: item.adopted || undefined,
    sha256: identity === undefined ? undefined : copy.sha256,
    revision: identity === undefined ? undefined : copy.revision,
  }
}
