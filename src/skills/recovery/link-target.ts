import { readlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import {
  physicalPath,
  isAccessDenied,
  stat,
  fileIdentity,
} from '../../files/index.ts'

// Whether a link may still lead to folder. On macOS, realpath fails on a
// link to a folder that Atlas may not search, because it opens that folder,
// so Atlas then reads the link's own text. A link that Atlas still cannot
// resolve because it may not search a folder along it may lead there, so
// Atlas cannot show that it changed. A link that does not resolve for
// another reason, as one to a missing folder, to itself or through a file,
// leads nowhere.
export function mayLeadTo(link: string, folder: string): boolean {
  try {
    return physicalPath(link) === folder
  } catch (error) {
    if (!isAccessDenied(error)) return false

    const target = deniedTarget(link)

    return target === undefined || !differentEntries(target, folder)
  }
}

// Whether Atlas may not search a folder along the link, so it cannot show
// where the link leads.
export function deniedLink(link: string): boolean {
  try {
    physicalPath(link)

    return false
  } catch (error) {
    return isAccessDenied(error)
  }
}

// The physical folder that a link's own text names, or undefined. Atlas
// resolves the folders above the last name in the text. A . or .. segment
// depends on where the folders before it lead, a target that is itself a
// link leads on, and Windows can spell link text with a \\?\ prefix, so none
// of them name a folder that Atlas can compare.
function deniedTarget(link: string): string | undefined {
  if (process.platform === 'win32') return undefined

  try {
    const text = readlinkSync(link)

    if (text.split('/').some((part) => part === '.' || part === '..'))
      return undefined

    const path = resolve(dirname(link), text)
    const folder = join(physicalPath(dirname(path)), basename(path))

    return stat(folder)?.isDirectory() ? folder : undefined
  } catch {
    return undefined
  }
}

// Whether two paths name two different entries. A disk that folds case or
// Unicode form spells one folder in several ways, so two spellings prove
// nothing alone. When Atlas cannot read an identity, it cannot show that the
// entries differ.
function differentEntries(path: string, other: string): boolean {
  if (path === other) return false

  try {
    const first = fileIdentity(path)
    const second = fileIdentity(other)

    return first !== undefined && second !== undefined && first !== second
  } catch {
    return false
  }
}
