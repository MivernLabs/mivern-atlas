type ReleaseTarget = {
  os: 'darwin' | 'linux' | 'windows'
  cpu: 'arm64' | 'x64'
  libc?: 'glibc' | 'musl'
  runner: string
}

export const targets = [
  { os: 'darwin', cpu: 'arm64', runner: 'macos-15' },
  { os: 'darwin', cpu: 'x64', runner: 'macos-15-intel' },
  {
    os: 'linux',
    cpu: 'x64',
    libc: 'glibc',
    runner: 'ubuntu-latest',
  },
  {
    os: 'linux',
    cpu: 'arm64',
    libc: 'glibc',
    runner: 'ubuntu-24.04-arm',
  },
  {
    os: 'linux',
    cpu: 'x64',
    libc: 'musl',
    runner: 'ubuntu-latest',
  },
  {
    os: 'linux',
    cpu: 'arm64',
    libc: 'musl',
    runner: 'ubuntu-24.04-arm',
  },
  { os: 'windows', cpu: 'x64', runner: 'windows-latest' },
  { os: 'windows', cpu: 'arm64', runner: 'windows-11-arm' },
] as const satisfies readonly ReleaseTarget[]

export function targetName({ os, cpu, libc }: ReleaseTarget): string {
  return `${os}-${cpu}${libc === 'musl' ? '-musl' : ''}`
}

export function compileTarget(target: ReleaseTarget): string {
  const variant = target.cpu === 'x64' ? '-baseline' : ''

  return targetName(target) + variant
}

export function binaryName(target: ReleaseTarget): string {
  const extension = target.os === 'windows' ? '.exe' : ''

  return `atlas-${targetName(target)}${extension}`
}

export function npmOs(target: ReleaseTarget): string {
  return target.os === 'windows' ? 'win32' : target.os
}

export type { ReleaseTarget }
