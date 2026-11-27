import { isAbsolute, resolve } from 'node:path'
import { type PathValue, anchorRoute } from '../../files/index.ts'
import { type SkillState } from './store.ts'
import { type SkillSelection, selectionDigest } from './records.ts'

export function personalSkillSource(
  home: PathValue,
  source: string,
  from?: string,
): string {
  if (source.startsWith('path:') && isAbsolute(source.slice(5)))
    return `path:${anchorRoute(home, source.slice(5))}`

  if (source.startsWith('catalog:')) {
    const separator = source.lastIndexOf(':')
    const catalog = source.slice(8, separator)

    if (isAbsolute(catalog) || (from && isAbsolute(from))) {
      return `catalog:${anchorRoute(home, resolve(from ?? home.written, catalog))}${source.slice(separator)}`
    }
  }

  return source
}

export function personalSelection(
  home: PathValue,
  selected: SkillSelection,
): SkillSelection {
  const selection = { ...selected }

  if (isAbsolute(selection.request)) {
    // A route with no folder in common with the home, such as one on another drive, stays absolute.
    const route = anchorRoute(home, selection.request)
    selection.request = isAbsolute(route) ? route : './' + route
  }

  if (selection.from && isAbsolute(selection.from))
    selection.from = anchorRoute(home, selection.from)

  return selection
}

export function migrateSkillState(
  raw: ReturnType<SkillState['read']>,
  home?: PathValue,
  hasProfile = false,
) {
  if (home === undefined) return raw

  const selections = { ...raw.selections }
  const pins = { ...raw.pins }

  for (const [name, selection] of Object.entries(selections)) {
    const pin = Object.hasOwn(pins, name) ? pins[name] : undefined

    if (!pin || pin.selection !== selectionDigest(selection)) continue

    const migrated = personalSelection(home, selection)

    if (hasProfile && !migrated.fixedHosts) migrated.hosts = []

    selections[name] = migrated

    pins[name] = {
      ...pin,
      source: personalSkillSource(home, pin.source, selection.from),
      selection: selectionDigest(migrated),
    }
  }

  return { ...raw, selections, pins }
}
