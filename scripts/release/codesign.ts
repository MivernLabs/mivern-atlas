import { type ReleaseTarget } from './targets'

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
