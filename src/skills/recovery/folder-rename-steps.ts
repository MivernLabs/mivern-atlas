import { basename, dirname, join } from 'node:path'
import { portablePath } from '../../files/index.ts'

// Name the child folders first so each step can still use its current parent.
export function folderRenameSteps(current: string, recorded: string): string {
  const steps: string[] = []

  while (current !== recorded && dirname(current) !== current) {
    const parent = dirname(current)
    const recordedName = basename(recorded)

    const currentName = basename(current)

    if (currentName !== recordedName) {
      steps.push(
        `Rename ${portablePath(current)} to ${portablePath(join(parent, recordedName))}.`,
      )

      if (currentName.normalize('NFC') === recordedName.normalize('NFC'))
        steps.push(
          'Copy both paths from this message because the names differ only in how they encode accents.',
        )
    }

    current = parent
    recorded = dirname(recorded)
  }

  return steps.join(' ')
}
