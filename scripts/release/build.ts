import { join } from 'node:path'
import { compile } from './compile'
import { binaryName, targetName, targets } from './targets'

const name = Bun.argv[2]
const target = targets.find((candidate) => targetName(candidate) === name)

if (!target) throw new Error(`Unknown release target "${name}".`)

compile(join('dist', 'release', binaryName(target)), name)
