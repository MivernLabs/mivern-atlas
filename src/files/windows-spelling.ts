import { win32 } from 'node:path'
import {
  mountedVolume,
  volumeGuidTarget,
  type WindowsVolumeCalls,
  WindowsPathError,
  windowsVolumeCalls,
} from './windows-volume.ts'

const maxMounts = 40

// A path in Windows's own spelling: the native real path of the deepest
// existing folder above it, plus the rest of the path. The native call
// follows subst and mapped drives, folder mounts and junctions the way
// Windows does, so two spellings of one folder meet here. It also spells 8.3
// short names in full, so both sides of a comparison must use this form. A
// mount point whose target the native call cannot reach, such as a junction
// to a missing folder on a volume GUID path, is read from its reparse data.
// A chain of mount points that comes back to one already followed is a loop,
// which keeps its own spelling, as a link loop does. A path that cannot be
// read stops with a WindowsPathError.
export function windowsSpelling(
  path: string,
  calls: WindowsVolumeCalls = windowsVolumeCalls(path),
  followed = new Set<string>(),
): string {
  for (let base = path; ; base = win32.dirname(base)) {
    const real = calls.realPath(base)

    if (real !== undefined) return win32.join(real, win32.relative(base, path))

    const key = base.toLowerCase()

    if (!followed.has(key)) {
      const target = calls.mountPoint(base)

      const mounted =
        target === undefined ? undefined : mountPath(target, calls)

      if (mounted !== undefined) {
        if (followed.size >= maxMounts)
          throw new WindowsPathError(path, 'ELOOP')

        followed.add(key)
        const below = win32.relative(base, path)

        return windowsSpelling(win32.join(mounted, below), calls, followed)
      }
    }

    if (win32.dirname(base) === base) return path
  }
}

// Where a mount point leads: a volume GUID path read on the volume's mount,
// a drive path or a UNC path. A volume that no drive or folder mounts leads
// nowhere Atlas can spell, so the mount point keeps its own spelling.
function mountPath(
  target: string,
  calls: WindowsVolumeCalls,
): string | undefined {
  const volume = volumeGuidTarget(target)

  if (volume !== undefined) {
    const root = mountedVolume(volume.name, calls)

    return root === undefined ? undefined : win32.join(root, volume.rest)
  }

  if (/^\\\?\?\\UNC\\/i.test(target)) return `\\\\${target.slice(8)}`
  if (/^\\\?\?\\[a-z]:\\/i.test(target)) return target.slice(4)

  return undefined
}
