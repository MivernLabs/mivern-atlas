import { join } from 'node:path'
import { type ReleaseTarget } from './targets'

// The hardened runtime blocks the JIT that Bun's JavaScriptCore needs. These
// are three of the five entitlements Bun's own notarized binary carries.
// Atlas loads no plug-ins or dynamic libraries, so it keeps library
// validation and ignores DYLD_* variables. A notarized build without the
// other two passed the release smoke test.
const entitlements = join(import.meta.dir, 'entitlements.plist')

// Apple silicon runs only signed code, and an ad hoc signature is enough for a
// binary that npm or a command-line download installs. Bun signs arm64 output
// ad hoc. The x64 output keeps the Developer ID signature of Bun's own binary,
// which compiling Atlas into it invalidates, so replace it with an ad hoc one.
export function signMacBinary(binary: string, target: ReleaseTarget): void {
  if (process.platform !== 'darwin')
    throw new Error(
      `Build ${target.os}-${target.cpu} on macOS so codesign can check its signature.`,
    )

  if (target.cpu === 'x64') {
    codesign(['--remove-signature', binary])
    codesign(['--sign', '-', binary])
  }

  codesign(['--verify', '--strict', '--verbose=2', binary])
}

// Notarization needs a Developer ID Application signature with the hardened
// runtime and a secure timestamp from Apple.
export function signWithDeveloperId(binary: string, identity: string): void {
  codesign([
    '--force',
    '--options',
    'runtime',
    '--timestamp',
    '--entitlements',
    entitlements,
    '--sign',
    identity,
    binary,
  ])

  codesign(['--verify', '--strict', '--verbose=2', binary])

  // codesign prints the signature details on stderr.
  const details = Bun.spawnSync(['codesign', '-dvv', binary]).stderr.toString()

  const signed =
    details.includes('(runtime)') &&
    details.includes(`Authority=${identity}`) &&
    /^Timestamp=/m.test(details)

  if (!signed)
    throw new Error(
      `${binary} lacks the hardened runtime, the ${identity} signature or a secure timestamp.\n${details}`,
    )
}

function codesign(args: string[]): void {
  const result = Bun.spawnSync(['codesign', ...args], {
    stdout: 'inherit',
    stderr: 'inherit',
  })

  if (!result.success)
    throw new Error(
      `codesign ${args[0]} failed (${result.signalCode ?? result.exitCode}).`,
    )
}
