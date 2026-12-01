import { realpathSync } from 'node:fs'
import { win32 } from 'node:path'

// How Windows reads the target of a link, from the folder that holds it.

// What a Windows link target is read against: the folder that holds the
// link, the drive root of that folder's real path, and the mounted root of a
// volume named by its GUID.
export type WindowsLinkFolder = {
  folder: string
  root: () => string
  volume: (name: string) => string | undefined
}

// The facts for a link folder on this system. Only the root comes from the
// native call, so the rest of a target keeps its own spelling, such as an
// 8.3 short name, which matches the rest of Atlas.
export function linkFolderOnDisk(folder: string): WindowsLinkFolder {
  return {
    folder,
    root: () => win32.parse(realpathSync.native(folder)).root,
    volume: mountedVolume,
  }
}

// The path a Windows link names. A target rooted at "\" takes the drive root
// of the real path of the link's folder, as Windows reads it, never a subst
// letter and never the drive Atlas runs from. A target that names a volume
// by its GUID takes the root where that volume is mounted. Windows reads
// ".." in a target as text, so the path collapses it before any folder is
// looked up. These targets name no single path, so the set keeps only the
// link:
// - a drive-relative target such as "D:x", which depends on each process's
//   current folder on that drive;
// - a UNC target without a share, such as "\\srv", which Windows would read
//   on the current drive;
// - a volume GUID that no mounted volume has;
// - any other device name after a "\??\" or "\\?\" prefix, such as
//   GLOBALROOT, which Atlas cannot map to a drive.
export function windowsLinkPath(
  text: string,
  { folder, root, volume }: WindowsLinkFolder,
): string | undefined {
  const named = /^\\(?:\\\?|\?\?)\\(volume\{[0-9a-f-]+\})(?:[\\/](.*))?$/i.exec(
    text,
  )

  if (named) {
    const mounted = volume(named[1]!)

    if (mounted === undefined) return undefined

    return win32.normalize(win32.join(mounted, named[2] ?? ''))
  }

  const prefixed = /^\\(?:\\\?|\?\?)\\/.test(text)
  const target = windowsTarget(text)

  if (/^[a-z]:(?![\\/])/i.test(target)) return undefined
  if (/^[\\/]{2}[^\\/]*[\\/]*$/.test(target)) return undefined
  if (prefixed && !/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(target)) return undefined

  if (/^[\\/](?![\\/])/.test(target))
    return win32.normalize(root() + target.slice(1))

  if (win32.isAbsolute(target)) return win32.normalize(target)

  return win32.normalize(win32.join(folder, target))
}

// A target rooted at "\" spelled on the drive letter of the link's folder,
// such as a mapped network drive or a subst of a whole volume. Guidance
// destinations keep that letter, so the set holds this spelling too. On a
// subst of a folder it names an unrelated path, which costs at most a
// needless refusal.
export function windowsRootedAlias(
  folder: string,
  text: string,
): string | undefined {
  const target = windowsTarget(text)

  if (/^\\(?:\\\?|\?\?)\\/.test(text)) return undefined
  if (!/^[\\/](?![\\/])/.test(target)) return undefined

  return win32.normalize(win32.parse(folder).root + target.slice(1))
}

// A junction or a link can report its target with a \??\ or \\?\ prefix.
export function windowsTarget(text: string): string {
  if (/^\\(?:\\\?|\?\?)\\UNC\\/i.test(text)) return `\\\\${text.slice(8)}`

  return text.replace(/^\\(?:\\\?|\?\?)\\/, '')
}

// The root where Windows mounts the volume of this GUID name, such as "C:\".
function mountedVolume(name: string): string | undefined {
  let mounted: string

  try {
    mounted = realpathSync.native(`\\\\?\\${name}\\`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined

    throw error
  }

  return mountRoot(mounted)
}

// A mount the rest of Atlas can spell: a drive path or a UNC path. A volume
// without a drive or folder, such as a recovery partition, has none.
export function mountRoot(path: string): string | undefined {
  return /^(?:[a-z]:\\|\\\\[^\\?.])/i.test(path) ? path : undefined
}
