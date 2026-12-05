import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { checkGithubInterrupt, type GithubSource } from '../github/index.ts'
import { type CommandScope, type OnProgress } from '../output/index.ts'
import { scopeDirectory } from './routes.ts'
import { catalogSkillUses } from './sources.ts'
import { lockedPin, SkillState } from './state/index.ts'
import { loadLockedSkill } from './sync/index.ts'

export async function checkSourceSkillPins(
  root: string,
  options: CommandScope & {
    home: string | undefined
    onProgress: OnProgress | undefined
    alias: string
    source: GithubSource
  },
): Promise<string[]> {
  const { scope: scopeType, flags, home, onProgress, alias, source } = options
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const state = ledger.read()
  const failures: string[] = []

  for (const name of catalogSkillUses(state.selections).get(alias) ?? []) {
    const selection = state.selections[name]!

    try {
      const pin = lockedPin(state, name, selection, flags)

      await loadLockedSkill({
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
    } catch (error) {
      checkGithubInterrupt()

      if (isProgrammingError(error)) throw error

      failures.push(
        `Skill ${name} (${selection.request}). ${errorMessage(error)}`,
      )
    }
  }

  return failures
}
