import { version } from '../../package.json'
import { AtlasError, errorMessage, isUnexpectedError } from '../errors/index.ts'
import { writeStderrLine } from '../terminal/index.ts'
import { writeAtlasError } from './error-output.ts'

// Bounds the cause chain that ATLAS_DEBUG prints, so a cycle cannot loop.
const causeLimit = 10

// Reports the error that ended a command. Only an unexpected error carries
// the version and the issue link. ATLAS_DEBUG=1 adds the stack and its causes
// for any error that Atlas does not explain with its own next steps.
export function reportFailure(error: unknown): void {
  if (error instanceof AtlasError) {
    writeAtlasError(error)

    return
  }

  writeAtlasError(
    isUnexpectedError(error)
      ? new AtlasError('unexpected', errorMessage(error), {
          why: `Atlas ${version}`,
          next: [
            'Report this error at https://github.com/MivernLabs/mivern-atlas/issues/new.',
          ],
        })
      : new AtlasError('failed', errorMessage(error)),
  )

  if (process.env.ATLAS_DEBUG === '1') {
    for (const line of debugTrace(error)) writeStderrLine(line)
  }
}

function debugTrace(error: unknown): string[] {
  const lines: string[] = []
  const seen = new Set<unknown>()
  // A thrown value that is not an Error has no stack beyond its message.
  let current: unknown = error instanceof Error ? error : undefined

  while (
    current !== undefined &&
    !seen.has(current) &&
    seen.size < causeLimit
  ) {
    seen.add(current)
    const prefix = seen.size === 1 ? '' : 'Caused by: '
    lines.push(prefix + describe(current))
    current = causeOf(current)
  }

  return lines
}

function causeOf(error: unknown): unknown {
  try {
    return error instanceof Error ? error.cause : undefined
  } catch {
    // A cause getter that throws ends the chain.
    return undefined
  }
}

function describe(error: unknown): string {
  try {
    if (error instanceof Error && typeof error.stack === 'string')
      return error.stack
  } catch {
    // A stack getter that throws falls back to the message below.
  }

  return errorMessage(error)
}
