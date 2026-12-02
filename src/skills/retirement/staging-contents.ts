import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type OutputPart } from '../../output/index.ts'
import { stat } from '../../files/index.ts'
import { unreadableStagingAdvice } from '../removal/index.ts'
import { previousCopyAdvice } from '../kept-staging-advice.ts'

// Advice for an unrecorded staging folder based on what it holds. Doctor keeps
// the delete command only when the folder holds nothing but a staged folder
// and, at most, an empty previous folder. Any other entry, link or unreadable
// entry withholds the delete command.
export function previousAdvice(folder: string): OutputPart[] | undefined {
  let entries: string[]

  try {
    entries = readdirSync(folder)
  } catch {
    return unreadableStagingAdvice
  }

  let unreadable = false

  for (const name of entries) {
    if (name !== 'staged' && name !== 'previous') return previousCopyAdvice

    const result = checkAllowedEntry(join(folder, name), name === 'previous')

    if (result === 'keep') return previousCopyAdvice
    if (result === 'unreadable') unreadable = true
  }

  return unreadable ? unreadableStagingAdvice : undefined
}

function checkAllowedEntry(
  path: string,
  mustBeEmpty: boolean,
): 'ok' | 'keep' | 'unreadable' {
  let entry: ReturnType<typeof stat>

  try {
    entry = stat(path)
  } catch {
    return 'unreadable'
  }

  if (entry?.isDirectory() !== true) return 'keep'
  if (!mustBeEmpty) return 'ok'

  try {
    return readdirSync(path).length === 0 ? 'ok' : 'keep'
  } catch {
    return 'unreadable'
  }
}
