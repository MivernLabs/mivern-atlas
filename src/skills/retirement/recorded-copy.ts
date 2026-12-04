import { type PathValue } from '../../files/index.ts'
import {
  type InstallPath,
  type SkillScope,
  installRecords,
} from '../state/index.ts'
import { unprovenCopy } from '../kept-copy.ts'
import { decodeRoute } from '../routes.ts'
import { tryIdentity } from './folder-match.ts'

// Match the folder to a local install record. Prefer a record that proves
// Atlas created the folder. Replacements and adopted copies can match
// their recorded routes so doctor can give sync's retirement advice.
export function recordedCopy(
  root: PathValue,
  scope: SkillScope,
  preferredName: string,
  copy: string,
  state: { installs?: Record<string, InstallPath[]> },
  sameFolder: (first: string, second: string) => boolean,
): { name: string; replaced: boolean; adopted?: true } | undefined {
  const identity = tryIdentity(copy)

  if (identity === undefined) return undefined

  const created = (record: InstallPath) =>
    unprovenCopy(record, identity) === undefined

  const replaced = (record: InstallPath) =>
    record.identity !== undefined && record.identity !== identity

  const matches = (name: string, check: (record: InstallPath) => boolean) =>
    (installRecords(state, name) ?? []).some((record) => {
      if (!check(record)) return false

      try {
        return sameFolder(
          decodeRoute(root, scope, name, record).destination,
          copy,
        )
      } catch {
        return false
      }
    })

  const names = [
    preferredName,
    ...Object.keys(state.installs ?? {}).filter(
      (name) => name !== preferredName,
    ),
  ]

  for (const name of names) {
    if (matches(name, created)) return { name, replaced: false }
  }

  for (const name of names) {
    if (matches(name, replaced)) return { name, replaced: true }
  }

  for (const name of names) {
    if (matches(name, (record) => record.adopted === true)) {
      return { name, replaced: false, adopted: true }
    }
  }
}
