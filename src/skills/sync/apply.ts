import { type OutputLine } from '../../output/index.ts'
import { type PathValue } from '../../files/index.ts'
import {
  type SkillState,
  type migrateSkillState,
  type SkillScope,
  type Skill,
  type SkillPin,
} from '../state/index.ts'
import { type ObsoleteCopy, removeObsolete } from '../retirement/index.ts'
import { applyInstall, type InstallPlan } from '../install/index.ts'
import { finishTransactions } from '../transactions/index.ts'
import { type Recovery, recoverSkills } from '../recovery/index.ts'
import { type SourceFolders } from '../source-holders.ts'
import { skillSyncState } from './state-write.ts'

export function applySkillSync(options: {
  scope: PathValue
  scopeType: SkillScope
  flags: string | undefined
  ledger: SkillState
  raw: ReturnType<SkillState['read']>
  state: ReturnType<typeof migrateSkillState>
  prepared: {
    recoveries: Recovery[]
    copies: {
      plan: InstallPlan
      name: string
      skill: Skill
      sha256: string
      pin: SkillPin
      text: string
    }[]
    retiredPublications: ObsoleteCopy[]
    sources: SourceFolders
  }
  hooks: { afterRemove?: (file: string) => void }
  migrationMessage: OutputLine
  skipped: { message: OutputLine }[]
}): OutputLine[] {
  const {
    scope,
    scopeType,
    flags,
    ledger,
    raw,
    state,
    prepared,
    hooks,
    migrationMessage,
    skipped,
  } = options

  const command = { scope: scopeType, flags }

  const recovered = recoverSkills(scope, command, prepared.recoveries, {
    afterRemove: hooks.afterRemove,
  })

  const completed = prepared.copies.flatMap(
    ({ plan, name, skill, sha256, pin, text }) => {
      ledger.cache(pin, text)

      return applyInstall({
        root: scope,
        scope: scopeType,
        flags,
        plan,
        name,
        skill,
        sha256,
      })
    },
  )

  const obsolete = prepared.copies.flatMap(({ plan }) =>
    removeObsolete(scope, command, plan, hooks.afterRemove),
  )

  obsolete.push(
    ...removeObsolete(scope, command, {
      items: [],
      obsolete: prepared.retiredPublications,
      sources: prepared.sources,
    }),
  )

  const { next, pinsChanged, selectionsChanged } = skillSyncState(
    raw,
    state,
    prepared.copies.map(({ name, pin, plan }) => ({
      name,
      pin,
      paths: plan.paths,
    })),
  )

  if (selectionsChanged) ledger.write(next)
  else if (pinsChanged) ledger.writePins(next)

  finishTransactions(
    scope,
    scopeType,
    completed,
    prepared.recoveries.filter(
      ({ transaction, adopted }) =>
        !adopted || Object.hasOwn(state.selections, transaction.name),
    ),
  )

  return [
    migrationMessage,
    ...skipped.map(({ message }) => message),
    ...recovered,
    ...prepared.copies.flatMap(({ plan }) => plan.summary),
    ...obsolete,
  ].filter(Boolean)
}
