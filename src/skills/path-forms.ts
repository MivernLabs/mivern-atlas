import { dirname, join, relative } from 'node:path'
import {
  physicalPath,
  portablePath,
  UnsafeDestination,
  windowsSpelling,
  WindowsPathError,
} from '../files/index.ts'
import {
  createWalkState,
  errorCode,
  maxLinks,
  resolvedForms,
  type PathFormWalk,
} from './link-walk.ts'

// The spellings of a protected skill path that guidance must not reach: the
// path as recorded and as it resolves through today's links. A path that
// Atlas cannot resolve for another reason, such as a folder it may not
// search, may lead into a copy, so it stops the write instead of counting as
// no path.
export function pathForms(path: string): string[] {
  return walkPathForms(path).forms
}

export function walkPathForms(path: string): PathFormWalk {
  const state = createWalkState()

  try {
    return {
      forms: withWindowsSpelling(resolvedForms(path, state)),
      cycle: state.cycle,
      unresolved: state.unresolved,
    }
  } catch (error) {
    const code = errorCode(error)

    // A Windows error already names the path and its own next step.
    if (code === undefined || error instanceof WindowsPathError) throw error

    const overLimit = (error as { overLimit?: boolean }).overLimit === true

    throw new UnsafeDestination(unresolvedMessage(path, code, { overLimit }), {
      cause: error,
    })
  }
}

// Optional alias lookups leave path failures to the recorded route checks.
export function tryPhysicalAlias(path: string): string | undefined {
  try {
    return physicalPath(path)
  } catch (error) {
    if (errorCode(error) === undefined) throw error

    return undefined
  }
}

export function physicalIfReadable(path: string): string {
  return tryPhysicalAlias(path) ?? path
}

// The recorded form and the forms of the deepest folder above the path that
// resolves, for a path whose own resolution may fail for any reason.
export function fallbackForms(path: string): string[] {
  let base = path

  for (;;) {
    try {
      const below = relative(base, path)

      const forms = resolvedForms(base).map((form) => join(form, below))

      return withWindowsSpelling([path, ...forms], { strict: false })
    } catch (error) {
      if (errorCode(error) === undefined) throw error
      if (dirname(base) === base) return [path]

      base = dirname(base)
    }
  }
}

// On Windows, each form also appears in Windows's own spelling, which
// planned destinations use too. A form that cannot be read there stops the
// write, except for a journal that recovery only drops, whose forms keep
// what they have.
function withWindowsSpelling(
  forms: string[],
  { strict = true }: { strict?: boolean } = {},
): string[] {
  if (process.platform !== 'win32') return [...new Set(forms)]

  const spelled = forms.flatMap((form) => {
    try {
      return [windowsSpelling(form)]
    } catch (error) {
      if (strict || errorCode(error) === undefined) throw error

      return []
    }
  })

  return [...new Set([...forms, ...spelled])]
}

// The message for a skill path that Atlas cannot resolve, by the code of
// the failure. Recovery gives the same message for a removal's route.
export function unresolvedMessage(
  path: string,
  code: string,
  options: { cycle?: boolean; overLimit?: boolean } = {},
) {
  const shown = portablePath(path)

  if (code === 'EACCES' || code === 'EPERM')
    return `Atlas cannot resolve skill path ${shown} (${code}). Give Atlas access to every folder along that path, then rerun.`

  if (code === 'ELOOP') {
    if (options.cycle)
      return `Atlas cannot resolve skill path ${shown} (ELOOP). It leads into a loop of links. Fix the loop, then rerun.`

    if (options.overLimit)
      return `Atlas cannot resolve skill path ${shown} (ELOOP). It leads through more than ${maxLinks} links. Shorten the chain of links, then rerun.`

    return `Atlas cannot resolve skill path ${shown} (ELOOP). It leads through more links than Atlas or the system can follow. Shorten the chain of links, then rerun.`
  }

  return `Atlas cannot resolve skill path ${shown} (${code}). Check each link and folder along that path, then rerun.`
}
