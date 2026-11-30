import { readlinkSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path'
import {
  physicalPath,
  isAccessDenied,
  stat,
  fileIdentity,
} from '../../files/index.ts'

// What Atlas can show about where a host skill folder link leads now,
// compared with the folder it led to when the install recorded the route.
// "unproven" means the link may still lead there. "changed" means it leads
// elsewhere and its own text reaches its target through no other link, so
// the link itself changed. "chained" means it leads elsewhere, but a link
// may lie among the folders above its text's target, as a .claude/skills
// link to current/skills with current a link the user repointed. The
// journal records only the physical destination, so it cannot show which
// of those links changed.
export type LinkLead = 'unproven' | 'changed' | 'chained'

export function linkLead(link: string, folder: string): LinkLead {
  if (mayLeadTo(link, folder)) return 'unproven'

  return plainTextParents(link) ? 'changed' : 'chained'
}

// Whether a link may still lead to folder. On macOS, realpath fails on a
// link to a folder that Atlas may not search, because it opens that folder,
// so Atlas then reads the link's own text. A link that Atlas still cannot
// resolve because it may not search a folder along it may lead there, so
// Atlas cannot show that it changed. A link that does not resolve for
// another reason, as one to a missing folder, to itself or through a file,
// leads nowhere.
function mayLeadTo(link: string, folder: string): boolean {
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

// Whether Atlas can show that no folder above the target that the link's
// text names is now a link. Atlas checks each folder the text passes
// through, from the link's folder for relative text and from the root for
// absolute text. Every folder before a .. segment is a plain folder, so
// joining it moves to the same folder that the system reaches. A missing
// entry or a file is not a link, and nothing below it can be one. An entry
// that Atlas cannot read may be a link, and so may text that Atlas cannot
// place, as a Windows path relative to a drive.
function plainTextParents(link: string): boolean {
  try {
    const text = localSpelling(readlinkSync(link))
    const { root } = parse(text)

    if (root !== '' && !isAbsolute(text)) return false

    const separators = process.platform === 'win32' ? /[\\/]/ : '/'
    const parts = text.slice(root.length).split(separators)
    let current = root === '' ? dirname(link) : root

    for (const part of parts.filter((part) => part !== '').slice(0, -1)) {
      current = join(current, part)
      const entry = stat(current)

      if (entry?.isSymbolicLink()) return false
      if (!entry?.isDirectory()) return true
    }

    return true
  } catch {
    return false
  }
}

// Windows can spell link text in the \\?\ or \??\ namespace, as \\?\C:\x
// or \\?\UNC\server\share. Atlas reads such text as the path that follows
// the prefix.
function localSpelling(text: string): string {
  if (process.platform !== 'win32') return text

  const prefix = /^\\(?:\\\?|\?\?)\\/

  if (!prefix.test(text)) return text

  const path = text.replace(prefix, '')

  return /^UNC\\/i.test(path) ? `\\\\${path.slice(4)}` : path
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
