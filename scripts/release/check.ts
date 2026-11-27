import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { version } from '../../package.json'
import { compile } from './compile'
import { generatePackages } from './packages'
import {
  binaryName,
  compileTarget,
  npmOs,
  targetName,
  targets,
} from './targets'

const hostLibc =
  process.platform === 'linux'
    ? runNode([
        '--input-type=module',
        '-e',
        "import { linuxLibc } from './scripts/release/libc.mjs'; process.stdout.write(linuxLibc())",
      ])
    : undefined

const host = targets.find(
  (target) =>
    npmOs(target) === process.platform &&
    target.cpu === process.arch &&
    ('libc' in target ? target.libc : undefined) === hostLibc,
)

if (!host)
  throw new Error(`No release target for ${process.platform}-${process.arch}.`)

mkdirSync('.tmp', { recursive: true })
const temporary = mkdtempSync(resolve('.tmp', 'atlas-release-check-'))

try {
  const binary = join(temporary, binaryName(host))
  const packages = join(temporary, 'npm')

  compile(binary, compileTarget(host))
  await generatePackages(temporary, [host], packages)
  console.log(runNode(['scripts/release/smoke.mjs', binary, version]))

  console.log(
    runNode([
      'scripts/release/install-check.mjs',
      packages,
      targetName(host),
      version,
    ]),
  )
} finally {
  rmSync(temporary, { recursive: true, force: true })
}

function runNode(args: string[]): string {
  const result = Bun.spawnSync(['node', ...args], { stderr: 'inherit' })

  if (!result.success) {
    throw new Error(
      `Node ${args[0]} failed (${result.signalCode ?? result.exitCode}).`,
    )
  }

  return result.stdout.toString().trim()
}
