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

  const recovered = recoverSkills(
    scope,
    { scope: scopeType, flags },
    prepared.recoveries,
  )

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
    removeObsolete(scope, { scope: scopeType, flags }, plan, hooks.afterRemove),
  )

  obsolete.push(
    ...removeObsolete(
      scope,
      { scope: scopeType, flags },
      {
        items: [],
        obsolete: prepared.retiredPublications,
        sources: prepared.sources,
      },
    ),
  )

  const pins = { ...state.pins }
  const records = { ...state.installs }

  for (const { name, pin, plan } of prepared.copies) {
    pins[name] = { ...pin, paths: plan.paths }
    records[name] = plan.paths
  }

  // A skipped personal selection keeps its install records, and the lock
  // keeps the routes an older version listed while their copies exist.
  const next = {
    selections: state.selections,
    pins,
    installs: records,
    lockRoutes: state.lockRoutes,
  }

  const changed =
    raw.legacyRoutes ||
    JSON.stringify(pins) !== JSON.stringify(raw.pins) ||
    JSON.stringify(records) !== JSON.stringify(raw.installs)

  if (JSON.stringify(state.selections) !== JSON.stringify(raw.selections))
    ledger.write(next)
  else if (changed) ledger.writePins(next)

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
