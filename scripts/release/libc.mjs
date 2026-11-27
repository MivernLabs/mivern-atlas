import { readFileSync } from 'node:fs'

export function linuxLibc() {
  try {
    const ldd = readFileSync('/usr/bin/ldd', 'utf8')

    if (ldd.includes('musl')) return 'musl'
    if (ldd.includes('GNU C Library')) return 'glibc'
  } catch {
    // Some Linux images omit ldd. Use the libraries Node loaded.
  }

  process.report.excludeNetwork = true
  const { header, sharedObjects } = process.report.getReport()

  if (header.glibcVersionRuntime) return 'glibc'

  return sharedObjects.some(
    (file) => file.includes('ld-musl-') || file.includes('libc.musl-'),
  )
    ? 'musl'
    : 'glibc'
}
