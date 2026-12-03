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
// Atlas created the folder. A replacement can match only its own recorded
// route, so doctor gives sync's retirement advice for that path.
export function recordedCopy(
  root: PathValue,
  scope: SkillScope,
  preferredName: string,
  copy: string,
  state: { installs?: Record<string, InstallPath[]> },
  sameFolder: (first: string, second: string) => boolean,
): { name: string; replaced: boolean } | undefined {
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

  if (matches(preferredName, created)) {
    return { name: preferredName, replaced: false }
  }

  for (const name of Object.keys(state.installs ?? {})) {
    if (name !== preferredName && matches(name, created)) {
      return { name, replaced: false }
    }
  }

  if (matches(preferredName, replaced)) {
    return { name: preferredName, replaced: true }
  }

  for (const name of Object.keys(state.installs ?? {})) {
    if (name !== preferredName && matches(name, replaced)) {
      return { name, replaced: true }
    }
  }
}
