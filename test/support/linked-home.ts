import { join } from 'node:path'
import { symlinkSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { directory } from './homes.ts'
import { commandStderr } from './command-stderr.ts'
import { childEnvironment } from './child-environment.ts'

// Each case here builds its own linked home, so it runs the same way on every
// platform. The shared suites also repeat their cases through a linked home.
export const cli = join(import.meta.dir, '../../src/main.ts')

export const instructions =
  '---\nname: review-check\ndescription: Review a bounded change.\n---\n\nReview the diff.\n'

// A real home and a link to it, the way /home can lead to /var/home.
export function linkedHome() {
  const real = directory('atlas-linked-home-')
  const link = join(directory('atlas-link-'), 'home')
  symlinkSync(real, link, 'dir')

  return { real, link }
}

export function profile(home: string, hosts: string[]) {
  mkdirSync(join(home, '.atlas'), { recursive: true })

  writeFileSync(
    join(home, '.atlas/atlas.json'),
    JSON.stringify({ schema: 1, packs: {}, hosts }),
  )
}

export function skill(parent: string) {
  const folder = join(parent, 'review-check')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), instructions)

  return folder
}

export function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: childEnvironment({
        PATH: '',
        CODEX_HOME: '',
        COPILOT_HOME: '',
        ...env,
      }),
    })

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: commandStderr(result.stderr.toString(), args),
    }
  }
}

export function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

export const root = process.getuid?.() === 0

export function catalogPack(
  catalog: string,
  pack: string,
  version: string,
  resources: object[],
) {
  mkdirSync(join(catalog, pack), { recursive: true })

  writeFileSync(
    join(catalog, pack, `${version}.json`),
    JSON.stringify({ schema: 1, name: pack, version, resources }),
  )
}
