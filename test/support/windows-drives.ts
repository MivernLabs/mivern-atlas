import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { parse } from 'node:path'

// Windows drive setups that tests build without a disk image: a subst drive,
// a mapped drive to the system drive's admin share, the system volume's GUID
// and folder mounts of that volume. Each probe runs before its tests register,
// so a test can skip with a reason instead of passing without running.

export type DriveProbe = { drive: string } | { skip: string }

function spawn(args: string[]) {
  try {
    return Bun.spawnSync(args)
  } catch {
    return undefined
  }
}

// A drive letter that a command can map. A letter that looks free can belong
// to a disconnected network drive, so each one is tried until a mapping
// works, and the probe removes that mapping right away.
function probeDrive(
  map: (drive: string) => string[],
  unmap: (drive: string) => string[],
  missing: string,
): DriveProbe {
  if (process.platform !== 'win32') return { skip: 'Windows only' }

  for (const letter of 'ZYXWVUTSRQPONMLKJIHGFED') {
    const drive = `${letter}:`

    if (existsSync(`${drive}\\`)) continue

    const mapped = spawn(map(drive))

    if (mapped === undefined) return { skip: missing }
    if (mapped.exitCode !== 0) continue

    spawn(unmap(drive))

    return { drive }
  }

  return { skip: `no drive letter maps (${missing})` }
}

export const substProbe = probeDrive(
  (drive) => ['subst', drive, tmpdir()],
  (drive) => ['subst', drive, '/d'],
  'subst is not available',
)

// The system drive's admin share, such as \\localhost\C$, which a mapped
// drive reaches over SMB on the runner itself.
export const adminShare =
  process.platform === 'win32'
    ? `\\\\localhost\\${parse(tmpdir()).root[0]}$`
    : ''

export const shareProbe = probeDrive(
  (drive) => ['net', 'use', drive, adminShare],
  (drive) => ['net', 'use', drive, '/delete', '/y'],
  'net use cannot map the admin share',
)

export function skipReason(probe: DriveProbe): string | undefined {
  return 'skip' in probe ? probe.skip : undefined
}

// A test name that carries the skip reason on Windows.
export function skippedName(name: string, reason: string | undefined) {
  return process.platform === 'win32' && reason !== undefined
    ? `${name} (skipped: ${reason})`
    : name
}

// The volume GUID of the system drive, from mountvol, so a link can name a
// real volume by its GUID.
export const systemVolume = (() => {
  if (process.platform !== 'win32') return undefined

  const listed = spawn(['mountvol', parse(tmpdir()).root, '/L'])

  return listed?.stdout
    .toString()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^\\\\\?\\Volume\{[0-9a-f-]+\}\\$/i.test(line))
})()

// mountvol creates folder mounts only for an administrator. "net session"
// answers only for one.
export const administrator =
  process.platform === 'win32' && spawn(['net', 'session'])?.exitCode === 0
