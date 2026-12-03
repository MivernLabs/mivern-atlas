import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deniedError } from './access.ts'
import {
  fixture,
  homeFixture,
  instructions,
  localSkill,
  success,
} from './skills.ts'
import { shownPath } from './shown-path.ts'

export type Profile = 'project' | 'personal' | 'skills-only'

export function unpinnedPathFixture(
  profile: Profile,
  destination: string,
  requested = '.agents/skills/old',
  options: { oldHost?: 'claude' | 'codex'; keepReviewPin?: boolean } = {},
) {
  const { oldHost, keepReviewPin } = options
  const cwd = fixture()
  const scope: 'project' | 'user' = profile === 'project' ? 'project' : 'user'
  const home = scope === 'user' ? homeFixture() : undefined
  const root = home ?? cwd
  const config = scope === 'user' ? join(root, '.atlas') : root
  const flags = home === undefined ? [] : ['--scope', 'user', '--home', home]

  localSkill(cwd)

  if (home !== undefined) mkdirSync(join(home, '.claude'))

  success(cwd, 'init', ...flags)
  success(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...flags)

  if (oldHost !== undefined) {
    mkdirSync(join(cwd, 'old'))

    writeFileSync(
      join(cwd, 'old/SKILL.md'),
      instructions.replace('name: review-check', 'name: old'),
    )

    success(cwd, 'skill', 'add', './old', '--host', oldHost, ...flags)
  }

  if (profile === 'skills-only') {
    renameSync(join(config, 'atlas.json'), join(config, 'saved-atlas.json'))
  }

  const lockFile = join(config, 'atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'))
  const route = { requested, destination }

  if (!keepReviewPin) delete lock.skills['review-check']

  if (oldHost !== undefined) lock.skills.old.paths = [route]

  writeFileSync(lockFile, JSON.stringify(lock))

  const installFile = join(root, '.atlas/skill-installs.json')

  writeFileSync(
    installFile,
    JSON.stringify({
      schema: 1,
      skills: oldHost === 'codex' ? {} : { old: [route] },
    }),
  )

  return { cwd, root, scope, home, flags, installFile }
}

export function deniedPath(path: string): string {
  return `Atlas cannot resolve skill path ${shownPath(path)} (${deniedError.code}). Give Atlas access to every folder along that path, then rerun.`
}
