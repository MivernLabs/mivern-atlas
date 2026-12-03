import { type OutputPart } from '../output/index.ts'
import { type SkillTransaction } from './transactions/index.ts'
import { keptStagingAdvice } from './kept-staging-advice.ts'
import {
  type UnprovenStaging,
  unprovenStaging,
  unprovenStagingAdvice,
} from './unproven-staging.ts'

// Recovery cannot prove it created the entry at the staging path of a
// dropped journal. It removes only an empty folder and never gives a delete
// command for what it leaves. A recorded tree can still support restore
// advice for the previous copy.
export function droppedStaging(journal: {
  transaction: SkillTransaction
  staging: string
  destination: string
  // Doctor's additional advice for a folder that another journal may need.
  protection?: OutputPart[] | undefined
}): { found: UnprovenStaging; advice?: OutputPart[] } {
  const { transaction, staging, destination, protection } = journal
  const found = unprovenStaging(staging)

  if (found === 'absent' || found === 'empty') return { found }

  const advice =
    found === 'nonempty'
      ? keptStagingAdvice({
          staging,
          destination,
          removal: transaction.removal === true,
          restorable: transaction.identity !== undefined,
          tree: transaction.previous,
          protection,
        })
      : (unprovenStagingAdvice(found) ?? [])

  return { found, advice }
}
