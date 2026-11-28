import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { commandPages } from './commands.ts'
import { packPages } from './packs.ts'

const root = join(import.meta.dir, '../../docs')

function generate(check: boolean): void {
  const files = { ...packPages(), ...commandPages() }
  const stale: string[] = []

  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)

    if (check) {
      if (
        !existsSync(target) ||
        readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== content
      )
        stale.push(path)
    } else {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, content)
    }
  }

  for (const directory of ['packs', 'reference/cli']) {
    const folder = join(root, directory)

    if (!existsSync(folder)) continue

    for (const name of readdirSync(folder)) {
      const path = `${directory}/${name}`

      if (!Object.hasOwn(files, path)) stale.push(path)
    }
  }

  if (stale.length) {
    throw new Error(
      `Generated docs are stale: ${stale.join(', ')}. Run bun scripts/docs/generate.ts and remove any obsolete pages.`,
    )
  }
}

const args = Bun.argv.slice(2)

if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
  console.error('Usage: bun scripts/docs/generate.ts [--check]')
  process.exitCode = 2
} else {
  try {
    generate(args[0] === '--check')
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
