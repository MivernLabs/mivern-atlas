import { AtlasError } from '../errors/index.ts'
import { GithubFileMissing, type GithubSource } from '../github/index.ts'
import { samePlace, stat } from '../files/index.ts'
import { userHome } from '../hosts/index.ts'
import { type CommandScope, type OnProgress } from '../output/index.ts'
import { scopeDirectory, selectionRoot } from './routes.ts'
import { SkillResourceMissing } from './load.ts'
import { lockedPin, SkillState, type SkillSelection } from './state/index.ts'
import { loadLockedSkill, LockedSkillChanged } from './sync/index.ts'

export function readCatalogSkills(
  root: string,
  scopeType: CommandScope['scope'],
  alias: string,
  home?: string,
  fromProject = false,
) {
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const state = ledger.read()

  const selections = Object.entries(state.selections).filter(
    ([, selection]) => {
      if (!selection.request.startsWith(`${alias}/`)) return false
      if (!fromProject) return selection.from === undefined

      return (
        selection.from !== undefined &&
        samePlace(selectionRoot(scope, selection), root)
      )
    },
  )

  return { scope, ledger, state, selections }
}

export function personalCatalogSkills(
  root: string,
  alias: string,
  home?: string,
) {
  if (stat(userHome(home)) === undefined) return undefined

  return readCatalogSkills(root, 'user', alias, home, true)
}

export async function checkSourceSkillPins(
  root: string,
  catalog: ReturnType<typeof readCatalogSkills>,
  options: CommandScope & {
    onProgress: OnProgress | undefined
    source: GithubSource
  },
): Promise<{
  revisions: Map<string, string>
  failures: {
    name: string
    selection: SkillSelection
    reason: 'missing' | 'changed'
  }[]
}> {
  const { scope: scopeType, flags, onProgress, source } = options
  const { scope, ledger, state, selections } = catalog
  const revisions = new Map<string, string>()

  const failures: {
    name: string
    selection: SkillSelection
    reason: 'missing' | 'changed'
  }[] = []

  for (const [name, selection] of selections) {
    const pin = lockedPin(state, name, selection, flags)

    try {
      const { skill } = await loadLockedSkill({
        root,
        scope,
        scopeType,
        flags,
        ledger,
        name,
        selection,
        pin,
        offline: false,
        onProgress,
        catalogSource: source,
      })

      if (skill.revision !== undefined) revisions.set(name, skill.revision)
    } catch (error) {
      if (error instanceof LockedSkillChanged) {
        failures.push({ name, selection, reason: 'changed' })
      } else if (
        error instanceof GithubFileMissing ||
        error instanceof SkillResourceMissing ||
        (error instanceof AtlasError &&
          error.code === 'github-directory-missing')
      ) {
        failures.push({ name, selection, reason: 'missing' })
      } else {
        // Report transport and credential failures with their own advice.
        throw error
      }
    }
  }

  return { revisions, failures }
}
