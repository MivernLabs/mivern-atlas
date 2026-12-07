import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { parse } from 'node:path'
import { childEnvironment } from './child-environment.ts'
import { test } from './homes.ts'

// Windows drive setups that tests build without a disk image: a subst drive,
// a mapped drive to the system drive's admin share, the system volume's GUID
// and folder mounts of the runner's volumes. Only files in
// test/skills/windows-drives/ may import this module because its probes
// map and unmap drives.

export type DriveProbe = { drive: string } | { skip: string }

const windows = process.platform === 'win32'

// The skip reason of a test that needs Windows and nothing more.
export const windowsOnly = windows ? undefined : 'Windows only'

function spawn(args: string[]) {
  try {
    return Bun.spawnSync(args, { env: childEnvironment({}) })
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
  if (!windows) return { skip: 'Windows only' }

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

let subst: DriveProbe | undefined
let share: DriveProbe | undefined

export function substProbe(): DriveProbe {
  subst ??= probeDrive(
    (drive) => ['subst', drive, tmpdir()],
    (drive) => ['subst', drive, '/d'],
    'subst is not available',
  )

  return subst
}

// The system drive's admin share, such as \\localhost\C$, which a mapped
// drive reaches over SMB on the runner itself.
export const adminShare = windows
  ? `\\\\localhost\\${parse(tmpdir()).root[0]}$`
  : ''

export function shareProbe(): DriveProbe {
  share ??= probeDrive(
    (drive) => ['net', 'use', drive, adminShare, '/persistent:no'],
    (drive) => ['net', 'use', drive, '/delete', '/y'],
    'net use cannot map the admin share',
  )

  return share
}

export function skipReason(probe: DriveProbe): string | undefined {
  return 'skip' in probe ? probe.skip : undefined
}

function volumes(): string[] {
  const listed = spawn(['mountvol'])

  return (
    listed?.stdout
      .toString()
      .split(/\r?\n/)
      .map((line) => line.trim()) ?? []
  )
}

// The volume GUID of the system drive, from mountvol, so a link can name a
// real volume by its GUID.
export function systemVolume(): string | undefined {
  if (!windows) return undefined

  const listed = spawn(['mountvol', parse(tmpdir()).root, '/L'])

  return listed?.stdout
    .toString()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^\\\\\?\\Volume\{[0-9a-f-]+\}\\$/i.test(line))
}

// A volume that no drive or folder mounts, such as the EFI partition, which
// a test can mount at a folder to read from it.
export function unmountedVolume(): string | undefined {
  if (!windows) return undefined

  const lines = volumes()

  return lines.find(
    (line, index) =>
      /^\\\\\?\\Volume\{[0-9a-f-]+\}\\$/i.test(line) &&
      lines[index + 1]?.includes('NO MOUNT POINTS'),
  )
}

// mountvol needs an elevated administrator, whose token carries the high
// mandatory level.
export function administrator(): boolean {
  return (
    windows &&
    spawn(['whoami', '/groups'])?.stdout.toString().includes('S-1-16-12288') ===
      true
  )
}

// Mount tests change the runner's volumes, so they run only on CI.
export function mountSkip(): string | undefined {
  if (!process.env.CI) return 'mount tests run only on CI'
  if (!administrator()) return 'mountvol needs administrator rights'

  return undefined
}

// A Windows test that cannot run here. On Windows CI that fails the test, so
// a runner image that loses subst, net use or rights shows up. Elsewhere the
// test skips with the reason in its name.
export function windowsTest(
  name: string,
  reason: string | undefined,
  body: () => void,
) {
  if (reason === undefined) return test(name, body)

  if (windows && process.env.CI)
    return test(name, () => {
      throw new Error(`This Windows CI runner cannot run this test: ${reason}`)
    })

  return test.skipIf(true)(
    windows ? `${name} (skipped: ${reason})` : name,
    body,
  )
}
