import { win32 } from 'node:path'
import {
  mountedVolume,
  volumeGuidTarget,
  type WindowsVolumeCalls,
  WindowsPathError,
  windowsVolumeCalls,
} from '../files/index.ts'

// How Windows reads the target of a link, from the folder that holds it.

// What a Windows link target is read against: the folder that holds the
// link, its native real path, the root of the volume that holds that real
// path, and the mounted root of a volume named by its GUID.
export type WindowsLinkFolder = {
  folder: string
  real: () => string
  root: () => string
  volume: (name: string) => string | undefined
}

// The facts for a link folder on this system, from the native calls: its
// real path and the root of the volume that holds it, which is a drive root
// or the folder a volume is mounted at. Each reading still keeps the rest of
// a target in its own spelling.
export function linkFolderOnDisk(
  folder: string,
  calls: WindowsVolumeCalls = windowsVolumeCalls(folder),
): WindowsLinkFolder {
  const real = () => {
    const path = calls.realPath(folder)

    if (path === undefined) throw new WindowsPathError(folder, 'ENOENT')

    return path
  }

  return {
    folder,
    real,
    root: () => calls.volumePath(real()),
    volume: (name) => mountedVolume(name, calls),
  }
}

// The path a Windows link names. A target rooted at "\" takes the root of
// the volume that holds the real path of the link's folder, as Windows reads
// it, never a subst letter and never the drive Atlas runs from. For a volume
// mounted at a folder, that root is the mount folder. A target that names a volume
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
  const named = volumeGuidTarget(text)

  if (named) {
    const mounted = volume(named.name)

    if (mounted === undefined) return undefined

    return win32.normalize(win32.join(mounted, named.rest))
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

// Other spellings of a Windows link target that guidance destinations may
// use, which the set holds too:
// - a target rooted at "\" on the drive letter of the link's folder, such as
//   a mapped network drive or a subst of a whole volume;
// - a relative target read from the native real path of the link's folder,
//   which climbs above the root of a subst drive as Windows does, up to the
//   root of the volume.
// On a subst of a folder, the first names an unrelated path, which costs at
// most a needless refusal.
export function windowsLinkAliases(
  text: string,
  { folder, real, root }: Pick<WindowsLinkFolder, 'folder' | 'real' | 'root'>,
): string[] {
  const target = windowsTarget(text)

  if (/^\\(?:\\\?|\?\?)\\/.test(text)) return []
  if (/^[a-z]:/i.test(target) || /^[\\/]{2}/.test(target)) return []

  if (/^[\\/]/.test(target))
    return [win32.normalize(win32.parse(folder).root + target.slice(1))]

  return [climbWithin(root(), real(), target)]
}

// A relative target read from folder, as Windows reads it on the device path:
// a ".." climbs above a subst drive's root, but never above the root of the
// volume, such as the folder a volume is mounted at.
function climbWithin(root: string, folder: string, target: string): string {
  const top = win32
    .normalize(root)
    .replace(/[\\/]+$/, '')
    .toLowerCase()

  let current = win32.normalize(folder)

  for (const part of target.split(/[\\/]/)) {
    if (part === '' || part === '.') continue

    if (part !== '..') {
      current = win32.join(current, part)
      continue
    }

    if (current.replace(/[\\/]+$/, '').toLowerCase() !== top)
      current = win32.dirname(current)
  }

  return win32.normalize(current)
}

// A junction or a link can report its target with a \??\ or \\?\ prefix.
export function windowsTarget(text: string): string {
  if (/^\\(?:\\\?|\?\?)\\UNC\\/i.test(text)) return `\\\\${text.slice(8)}`

  return text.replace(/^\\(?:\\\?|\?\?)\\/, '')
}
