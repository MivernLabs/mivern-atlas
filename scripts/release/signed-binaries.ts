import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256File } from './checksum'
import { binaryName, targets } from './targets'

// prepare runs on Linux, where codesign is unavailable. It accepts a signed
// macOS binary only when the file matches the hash the signing job recorded
// after its smoke test and differs from the unsigned build binary, so a
// missing or substituted artifact can never ship an unsigned binary.
export async function applySignedBinaries(
  signed: string,
  binaries: string,
): Promise<void> {
  for (const target of targets.filter(({ os }) => os === 'darwin')) {
    const name = binaryName(target)
    const signedBinary = join(signed, name)
    const recorded = `${signedBinary}.sha256`

    if (!existsSync(signedBinary) || !existsSync(recorded))
      throw new Error(
        `The signing job left no ${name} and ${name}.sha256 in ${signed}. Re-run failed jobs.`,
      )

    const expected = readFileSync(recorded, 'utf8').split(/\s/)[0]
    const actual = await sha256File(signedBinary)

    if (actual !== expected)
      throw new Error(`${signedBinary} does not match ${recorded}.`)

    if (actual === (await sha256File(join(binaries, name))))
      throw new Error(`${signedBinary} is the unsigned build binary.`)

    copyFileSync(signedBinary, join(binaries, name))
  }
}
