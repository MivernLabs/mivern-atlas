import { join } from 'node:path'
import { signMacBinary } from './codesign'
import { compile } from './compile'
import { generatePackages } from './packages'

import { binaryName, compileTarget, targetName, targets } from './targets'

const name = Bun.argv[2]
const target = targets.find((candidate) => targetName(candidate) === name)

if (!target) throw new Error(`Unknown release target "${name}".`)

const binary = join('dist', 'release', binaryName(target))

compile(binary, compileTarget(target))

if (target.os === 'darwin') signMacBinary(binary, target)

generatePackages('dist/release', [target], 'dist/npm')
