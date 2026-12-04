import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { mark, type OutputPart } from '../../output/index.ts'
import { portablePath, stat } from '../../files/index.ts'
import {
  previousCopyAdvice,
  reselectRestoredSkillAdvice,
} from '../kept-staging-advice.ts'
import {
  recordId,
  stagingPrefix,
  transactionId,
} from '../transactions/index.ts'
import { unreadableStagingAdvice } from '../unproven-staging.ts'

// Without a journal, the layout only tells us where to look for a copy.
export function unrecordedStagingAdvice(folder: string): OutputPart[] {
  const previous = join(folder, 'previous')

  try {
    if (!stat(previous)?.isDirectory() || readdirSync(previous).length === 0)
      return previousCopyAdvice

    const copyName = stagingCopyName(folder)

    if (copyName === undefined) return previousCopyAdvice

    return [
      ...previousCopyAdvice,
      '\nThe "previous" folder may hold only part of the copy.',
      ...manualRestoreAdvice(join(dirname(folder), copyName)),
      ...reselectRestoredSkillAdvice,
    ]
  } catch {
    return unreadableStagingAdvice
  }
}

function stagingCopyName(folder: string): string | undefined {
  const name = basename(folder)

  if (!name.startsWith(stagingPrefix) || !transactionId.test(recordId(name)))
    return

  const copyName = name.slice(stagingPrefix.length, name.lastIndexOf('.'))

  if (copyName === '' || copyName === '.' || copyName === '..') return

  return copyName.toLowerCase()
}

function manualRestoreAdvice(destination: string): OutputPart[] {
  const copy = mark('path', portablePath(destination))
  const condition = '\nIf "previous" holds the skill copy you want, '

  if (stat(destination) !== undefined) {
    return [
      condition,
      'move the entry at ',
      copy,
      ' aside, then move "previous" to ',
      copy,
      '.',
    ]
  }

  return [condition, 'move it back to ', copy, ' once that path is vacant.']
}
