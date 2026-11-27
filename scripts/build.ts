import { compile } from './release'

const output =
  process.platform === 'win32' ? './dist/atlas.exe' : './dist/atlas'

try {
  compile(output)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
