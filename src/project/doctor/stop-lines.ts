import {
  type Diagnostic,
  type DiagnosticRecovery,
  renderLine,
  type OutputLine,
} from '../../output/index.ts'
import { type AdviceLine, conditionalTargetAdvice } from '../../skills/index.ts'
import { type SyncStage } from './sync-stops.ts'

// An item sync stops on, as SyncStops records it. message tells a stop's
// line apart from another line about the same file. cause is the stop
// alone, for a line that names an earlier stop. name is what a later line
// calls this stop, when its file alone is not enough. origin names what
// failed, such as a folder that several skills need, when stops with
// different messages share one fix.
export type Stop = {
  stage: SyncStage
  file: string
  message?: string
  cause?: OutputLine
  name?: string
  origin?: string
  recovery?: DiagnosticRecovery | undefined
}

// A recovery reason can name the location when several stops share a headline.
export function stopCauseKey(
  message: string,
  recovery?: DiagnosticRecovery,
): string {
  return recovery?.why === undefined ? message : `${message}\0${recovery.why}`
}

// The stop that a line reports, if any.
export function stopOf(
  item: Diagnostic,
  stops: readonly Stop[],
): Stop | undefined {
  return stops.find(
    (stop) =>
      item.file === stop.file &&
      (stop.message === undefined ||
        stopCauseKey(renderLine(item.message), item.recovery) ===
          stopCauseKey(stop.message, stop.recovery)),
  )
}

// A later stop's line as a warning that names the stop before it.
export function defer(
  item: Diagnostic,
  earlier: Stop,
  stop?: Stop,
): Diagnostic {
  return {
    ...item,
    ok: true,
    level: 'warn',
    message: conditionalTargetAdvice(
      stop?.cause ?? item.message,
      earlier.name ?? earlier.file,
    ),
  }
}

// A line without the advice builder that settle() has used.
export function withoutAdvice(item: AdviceLine): Diagnostic {
  const line = { ...item }
  delete line.advice

  return line
}
