import { type Stats } from 'node:fs'
import { portablePath } from '../files/index.ts'
import { scopedCommand } from '../output/index.ts'

export function copyFileObstruction(path: string, recorded: boolean): string {
  const kind = recorded ? 'recorded skill copy path' : 'skill copy path'

  return `A file occupies the ${kind} ${portablePath(path)}. Move the file aside.`
}

export function copyFileAdvice(
  obstruction: string,
  flags: string | undefined,
): string {
  return `${obstruction} Then run ${scopedCommand('atlas sync', flags)}.`
}

export class BlockedSkillCopy extends Error {
  readonly obstruction: string

  constructor(
    path: string,
    options: {
      recorded: boolean
      flags: string | undefined
      rerunAdd?: boolean | undefined
    },
  ) {
    const { recorded, flags, rerunAdd } = options
    const obstruction = copyFileObstruction(path, recorded)

    super(
      rerunAdd
        ? `${obstruction} Then run the command again.`
        : copyFileAdvice(obstruction, flags),
    )

    this.obstruction = obstruction
  }
}

export function checkCopyFolder(
  path: string,
  entry: Stats | undefined,
  options: ConstructorParameters<typeof BlockedSkillCopy>[1],
): void {
  if (entry && !entry.isDirectory()) throw new BlockedSkillCopy(path, options)
}
