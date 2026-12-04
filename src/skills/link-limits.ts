import { lstatSync, type Stats } from 'node:fs'
import { UnsafeDestination } from '../files/index.ts'
import { unresolvedMessage, walkPathForms } from './path-forms.ts'
import { type PathFormWalk } from './link-forms.ts'
import { errorCode, isBrokenPathCode } from './link-walk.ts'

type LinkLoopOutcome =
  | { kind: 'cycle' }
  | { kind: 'missing' }
  | { kind: 'reachable' }
  | { kind: 'unknown'; overLimit: boolean }

// Classifies a path whose lstat threw ELOOP by walking its forms.
// Only a proven cycle or a resolved target with no existing entry counts as
// absent. Reachable or unresolved paths stop with Atlas's ELOOP message.
function classifyLinkLoop(path: string, walk?: PathFormWalk): LinkLoopOutcome {
  let walked: PathFormWalk

  if (walk !== undefined) {
    walked = walk
  } else {
    try {
      walked = walkPathForms(path)
    } catch (error) {
      if (
        error instanceof UnsafeDestination &&
        errorCode(error.cause) === 'ELOOP'
      ) {
        const overLimit =
          (error.cause as { overLimit?: boolean })?.overLimit === true

        return { kind: 'unknown', overLimit }
      }

      throw error
    }
  }

  if (walked.cycle) return { kind: 'cycle' }

  for (const form of walked.forms) {
    if (form === path) continue

    try {
      if (lstatSync(form, { throwIfNoEntry: false }) !== undefined)
        return { kind: 'reachable' }
    } catch (error) {
      if (isBrokenPathCode(errorCode(error))) continue

      throw error
    }
  }

  if (walked.unresolved) return { kind: 'unknown', overLimit: false }

  return { kind: 'missing' }
}

function linkLoopError(
  path: string,
  outcome: Exclude<LinkLoopOutcome, { kind: 'missing' }>,
  cause?: unknown,
): UnsafeDestination {
  const options =
    outcome.kind === 'cycle'
      ? { cycle: true }
      : outcome.kind === 'unknown' && outcome.overLimit
        ? { overLimit: true }
        : {}

  return new UnsafeDestination(unresolvedMessage(path, 'ELOOP', options), {
    cause,
  })
}

// Throws Atlas's ELOOP error when a path whose forms resolved still hits the
// kernel link limit without proving a cycle or a missing target.
function rejectKernelLinkLimit(
  path: string,
  cause: unknown,
  walk?: PathFormWalk,
): void {
  const outcome = classifyLinkLoop(path, walk)

  if (outcome.kind === 'reachable' || outcome.kind === 'unknown')
    throw linkLoopError(path, outcome, cause)
}

// Checks whether a path whose forms resolved still hits the kernel link limit
// without proving a cycle or a missing target, so doctor matches sync.
export function checkKernelLinkLimit(path: string, walk: PathFormWalk): void {
  try {
    lstatSync(path, { throwIfNoEntry: false })
  } catch (error) {
    if (errorCode(error) === 'ELOOP') rejectKernelLinkLimit(path, error, walk)
  }
}

// Reads a recorded skill destination. A broken path or a proven link cycle or
// missing target means no copy can exist there. A chain that reaches an entry
// or cannot be proven absent stops with Atlas's path message.
export function statOptionalSkillPath(path: string): Stats | undefined {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch (error) {
    const code = errorCode(error)

    if (code === undefined) throw error

    if (code === 'ELOOP') {
      rejectKernelLinkLimit(path, error)

      return undefined
    }

    if (isBrokenPathCode(code)) return undefined

    throw new UnsafeDestination(unresolvedMessage(path, code), { cause: error })
  }
}

// Reads an active retiring skill destination. Active retirement keeps the
// planning stop that #222 pinned for broken paths and proven cycles. A
// resolved dangling chain past the kernel limit counts as absent, matching
// Linux.
export function statRetiringSkillPath(path: string): Stats | undefined {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch (error) {
    const code = errorCode(error)

    if (code === undefined) throw error

    if (code === 'ELOOP') {
      const outcome = classifyLinkLoop(path)

      if (outcome.kind === 'missing') return undefined

      throw linkLoopError(path, outcome, error)
    }

    throw new UnsafeDestination(unresolvedMessage(path, code), { cause: error })
  }
}
