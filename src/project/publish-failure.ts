import { dirname, join } from 'node:path'
import { AtlasError, errorMessage } from '../errors/index.ts'
import { type StagedFile, readBytes, stat } from '../files/index.ts'
import { mark } from '../output/index.ts'
import { type ProjectContext, label } from './context.ts'
import { type FileWrite } from './write-plan.ts'
import { scopeDirectory } from './scopes/index.ts'
import { hostDestination, claudeFiles } from './host-targets.ts'

export function raceMessage(file: string): string {
  return `${file} changed during sync. Rerun the command.`
}

// Throws when the guidance file at write's destination no longer holds the
// bytes the plan read, or when a Claude bridge appeared for its scope.
export function checkGuidance(context: ProjectContext, write: FileWrite): void {
  const { path, destination, file, current, boundary, folder, bridge } = write
  let unchanged = false

  try {
    const directory =
      folder === undefined ? undefined : scopeDirectory(context, folder)

    let hasBridge = false

    if (bridge && directory) {
      hostDestination(context, join(directory, '.claude', 'CLAUDE.md'))
      hasBridge = claudeFiles(context, directory).length > 0
    }

    if (
      !hasBridge &&
      hostDestination(context, path, boundary) === destination
    ) {
      const latest = readBytes(destination)

      unchanged =
        current === undefined
          ? latest === undefined
          : latest !== undefined && current.equals(latest)
    }
  } catch (error) {
    throw new Error(raceMessage(file), { cause: error })
  }

  if (!unchanged) throw new Error(raceMessage(file))
}

// Codes that mean the system refused Atlas a write, such as a folder
// without write access or a read-only volume. Windows reports a denied
// write as EPERM.
const refusals = new Set(['EACCES', 'EPERM', 'EROFS'])

// The Atlas message for a write the system refused at destination, or
// undefined for any other failure. It names the nearest existing folder on
// the way to destination, because a missing folder cannot refuse anything.
export function refusedWrite(
  context: ProjectContext,
  destination: string,
  error: unknown,
  { restored = false } = {},
): AtlasError | undefined {
  const code = (error as NodeJS.ErrnoException | undefined)?.code

  if (code === undefined || !refusals.has(code)) return undefined

  let folder = dirname(destination)

  while (!stat(folder) && dirname(folder) !== folder) folder = dirname(folder)

  const shown = label(context, folder) || '.'

  const outcome = restored
    ? 'Atlas put back the files it had already changed.'
    : 'Atlas changed no guidance, manifest or lock file.'

  return new AtlasError('write-refused', `Atlas cannot write to ${shown}.`, {
    why: `The system refused the write with ${code}. ${outcome}`,
    next: [
      [
        'Give your user write access to ',
        mark('path', shown),
        ', then rerun the command.',
      ],
    ],
  })
}

// Puts back every published file, newest first, and returns the error to
// report for the failure that stopped the publication at publishing.
export function rolledBack(
  context: ProjectContext,
  {
    error,
    publishing,
    published,
  }: { error: unknown; publishing: string; published: StagedFile[] },
): unknown {
  const kept: string[] = []
  const failures: unknown[] = []

  for (const file of [...published].reverse()) {
    try {
      file.restore()
    } catch (failure) {
      kept.push(label(context, file.destination))
      failures.push(failure)
    }
  }

  if (kept.length === 0)
    return refusedWrite(context, publishing, error, { restored: true }) ?? error

  return new Error(
    `${errorMessage(error)} Atlas could not put back ${kept.join(', ')}. Rerun the command.`,
    { cause: new AggregateError([error, ...failures]) },
  )
}
