import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { directory, homeDirectory } from './homes.ts'

export const cli = fileURLToPath(new URL('../../src/main.ts', import.meta.url))

export const instructions =
  '---\nname: review-check\ndescription: Review a bounded change.\n---\n\nReview the diff.\n'

export function fixture() {
  return directory('atlas-skill-test-')
}

export function homeFixture() {
  return homeDirectory('atlas-skill-test-home-')
}

export function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: { ...process.env, PATH: '', CODEX_HOME: '', COPILOT_HOME: '' },
  })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

export function localSkill(root: string) {
  const directory = join(root, 'review-check')
  mkdirSync(directory)
  writeFileSync(join(directory, 'SKILL.md'), instructions)

  return directory
}

export function selectProjectHosts(cwd: string, hosts: string[]) {
  const path = join(cwd, 'atlas.skills.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  manifest.skills['review-check'].hosts = hosts
  writeFileSync(path, JSON.stringify(manifest))
}
