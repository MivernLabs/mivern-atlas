import { dirname } from 'node:path'
import { AtlasError, errorMessage } from '../../errors/index.ts'
import { type StagedFile, stat } from '../../files/index.ts'
import { mark } from '../../output/index.ts'
import { type ProjectContext, label } from '../context.ts'

export function raceMessage(file: string): string {
  return `${file} changed during sync. Rerun the command.`
}

// Codes that mean the system refused Atlas a write. Windows reports a
// denied write, and a file that another program holds open, as EPERM.
const refusals = new Set(['EACCES', 'EPERM', 'EROFS'])

function refusalCode(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | undefined)?.code

  return code !== undefined && refusals.has(code) ? code : undefined
}

// How a folder or file appears in a message, as text for the headline and
// as parts for a next step. The project root has no relative path of its
// own.
function shown(context: ProjectContext, path: string) {
  const route = label(context, path).replace(/\/$/, '')

  if (route === '')
    return { text: 'the project folder', parts: ['the project folder'] }

  return { text: route, parts: [mark('path', route)] }
}

// The Atlas message for a write the system refused while Atlas staged a
// file for destination, or undefined for any other failure. Staging changes
// no destination. The message names the nearest folder on the way to
// destination that Atlas can see, because a missing folder refuses nothing.
export function refusedFolder(
  context: ProjectContext,
  destination: string,
  error: unknown,
): AtlasError | undefined {
  const code = refusalCode(error)

  if (code === undefined) return undefined

  let folder = dirname(destination)

  while (dirname(folder) !== folder && !visible(folder))
    folder = dirname(folder)

  const name = shown(context, folder)

  if (code === 'EROFS')
    return new AtlasError(
      'write-refused',
      `Atlas cannot write to ${name.text}.`,
      {
        why: 'It is on a read-only volume (EROFS).',
        next: ['Remount the volume with write access, then rerun the command.'],
      },
    )

  return new AtlasError(
    'write-refused',
    `Atlas cannot write to ${name.text}.`,
    {
      why: `The system refused the write with ${code}.`,
      next: [
        [
          'Give your user write access to ',
          ...name.parts,
          ', then rerun the command.',
        ],
      ],
    },
  )
}

// Whether lstat finds folder. A folder above it that Atlas may not search
// hides it as well.
function visible(folder: string): boolean {
  try {
    return stat(folder) !== undefined
  } catch {
    return false
  }
}

// The Atlas message for a change the system refused while Atlas published
// file, or undefined for any other failure. Staging in the same folder
// worked, so the file itself refused, for example because it is read-only
// or another program holds it.
function refusedChange(
  file: string,
  error: unknown,
  restored: boolean,
): AtlasError | undefined {
  const code = refusalCode(error)

  if (code === undefined) return undefined

  const outcome = restored
    ? ' Atlas put back the files it had already changed.'
    : ''

  return new AtlasError('write-refused', `Atlas cannot change ${file}.`, {
    why: `The system refused the change with ${code}.${outcome}`,
    next: [
      [
        'Close any program that holds ',
        mark('path', file),
        ' and check that you may change it, then rerun the command.',
      ],
    ],
  })
}

// Puts back every published file, newest first, and returns the error to
// report for the failure that stopped the publication at publishing, the
// label of the file Atlas was publishing.
export function rolledBack({
  error,
  publishing,
  published,
}: {
  error: unknown
  publishing: string
  published: StagedFile[]
}): unknown {
  const kept: string[] = []
  const failures: unknown[] = []
  let restored = false

  for (const file of [...published].reverse()) {
    try {
      restored = file.restore() || restored
    } catch (failure) {
      kept.push(errorMessage(failure))
      failures.push(failure)
    }
  }

  if (kept.length === 0)
    return refusedChange(publishing, error, restored) ?? error

  return new Error(
    `${errorMessage(error)} Atlas could not put back every file. ${kept.join(' ')} Rerun the command.`,
    { cause: new AggregateError([error, ...failures]) },
  )
}
