import { type OutputPart } from '../output/index.ts'
import { type PathValue } from '../files/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillTransaction } from './transactions.ts'
import { keptStagingAdvice } from './kept-staging-advice.ts'
import { unprovenStaging, unprovenStagingAdvice } from './removal/index.ts'

// What sits at the staging path of a journal that recovery drops, one that
// never recorded its staging folder or one whose staging folder came with a
// copied project or profile, and the advice for it. Recovery removes an
// empty folder there. A folder that holds anything stays. A copied staging
// folder with a non-empty previous folder gets no delete command. A folder
// above the staging path that leads through a link may lead to a folder of
// the user's. A path Atlas cannot read may hold anything. Both get no
// command and stay. Sync and doctor share this.
export function droppedStaging(
  root: PathValue,
  scope: SkillScope,
  journal: {
    transaction: SkillTransaction
    staging: string
    destination: string
    // The advice in place of the delete command, for a folder that stays.
    deletion?: OutputPart[] | undefined
  },
): { found: ReturnType<typeof unprovenStaging>; advice?: OutputPart[] } {
  const { transaction, staging, destination, deletion } = journal
  const found = unprovenStaging(staging)

  if (found === 'absent' || found === 'empty') return { found }

  const advice =
    unprovenStagingAdvice(staging) ??
    keptStagingAdvice(root, scope, {
      staging,
      destination,
      removal: transaction.removal === true,
      // A journal without a staging identity never moved a copy into its
      // staging folder.
      restorable: transaction.identity !== undefined,
      tree: transaction.previous,
      deletion,
    })

  return { found, advice }
}
