import { readlinkSync } from 'node:fs'

// A link whose target is missing, a loop, or a file in place of a folder.
// Recovery leaves such a link alone, so it does not stop a guidance write.
const brokenCodes = new Set(['ENOENT', 'ELOOP', 'ENOTDIR'])

export function isBrokenPathCode(code: string | undefined): boolean {
  return code !== undefined && brokenCodes.has(code)
}

export function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code
}

export const maxLinks = 40

type LinkVisit = {
  path: string
  canonical: string
} & ({ remaining: number } | { form: string })

type WalkStop =
  | { kind: 'end' | 'cycle' | 'revisit' | 'limit' }
  | { kind: 'unreadable'; error: unknown }

type VisitDepth = { size: number; floor: number }

export function walkLinks<Visit extends LinkVisit>({
  next,
  follow,
  hops = 0,
}: {
  next: (consumeTo: (depth: number) => void) => Visit | undefined
  follow: (visit: Visit, text: string, hops: number) => boolean
  hops?: number
}): WalkStop & { links: string[] } {
  const links = new Set<string>()
  const visits = new Map<string, VisitDepth[]>()
  const open: VisitDepth[] = []

  const consumeTo = (depth: number) => {
    for (const visit of open) {
      visit.floor = Math.min(visit.floor, depth)
    }
  }

  const stop = (reason: WalkStop) => ({ ...reason, links: [...links] })

  for (;;) {
    const visit = next(consumeTo)

    if (visit === undefined) return stop({ kind: 'end' })

    // Route visits prove a loop when the walk returns to the same link
    // without consuming its original suffix. Native resolution can hide
    // intermediate steps, so forms require the same full spelling.
    const key = 'form' in visit ? visit.form : visit.canonical
    const priorVisits = visits.get(key)

    if (priorVisits?.some(({ floor, size }) => floor >= size)) {
      return stop({ kind: 'cycle' })
    }

    // Visiting a link again with a different remaining path is not a proven loop.
    if ('form' in visit && links.has(visit.canonical)) {
      return stop({ kind: 'revisit' })
    }

    if (hops >= maxLinks) return stop({ kind: 'limit' })

    const size = 'remaining' in visit ? visit.remaining : 0
    const snapshot = { size, floor: size }
    open.push(snapshot)

    if (priorVisits) {
      priorVisits.push(snapshot)
    } else {
      visits.set(key, [snapshot])
    }

    links.add(visit.canonical)
    hops++

    let text: string

    try {
      text = readlinkSync(visit.path)
    } catch (error) {
      return stop({ kind: 'unreadable', error })
    }

    if (!follow(visit, text, hops)) return stop({ kind: 'end' })
  }
}
