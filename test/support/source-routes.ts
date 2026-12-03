import { join } from 'node:path'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import {
  expectNoOutput,
  fixture,
  instructions,
  localSkill,
  success,
  type run,
} from './skills.ts'

// Shared fixtures for tests of copies that hold, or sit on the route to,
// another selected skill's source.
export function expectNoDeleteAdvice(result: ReturnType<typeof run>) {
  expectNoOutput(result, 'To delete')
  expectNoOutput(result, 'rm -r')
  expectNoOutput(result, 'Remove-Item')
}

export function climbOutSetup(options: { add?: boolean } = {}) {
  const { add = true } = options
  const cwd = fixture()
  localSkill(cwd)
  const extParent = join(cwd, 'ext-parent')
  const ext = join(extParent, 'ext')
  mkdirSync(ext, { recursive: true })

  writeFileSync(
    join(ext, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: ext-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const copy = join(cwd, '.agents/skills/review-check')

  symlinkSync(
    '.agents/skills/review-check/../../../ext-parent',
    join(cwd, 'b-src'),
    'dir',
  )

  if (add) success(cwd, 'skill', 'add', './b-src/ext', '--host', 'codex')

  return { cwd, copy }
}

export const extNote =
  'This folder holds the source of the selected skill "ext-check". Leave it in place.'

export function linkChain(
  cwd: string,
  name: string,
  target: string,
  hops: number,
) {
  const chainDir = join(cwd, name)
  mkdirSync(chainDir)
  symlinkSync(target, join(chainDir, `l${hops}`), 'dir')

  for (let index = hops - 1; index >= 0; index--) {
    symlinkSync(
      join(chainDir, `l${index + 1}`),
      join(chainDir, `l${index}`),
      'dir',
    )
  }

  return join(chainDir, 'l0')
}

// review-check installed for codex with a nested skill folder in it, and
// with add, nested-check added from that folder inside the copy.
export function nestedSource(add = true) {
  const cwd = fixture()
  const nested = join(localSkill(cwd), 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: nested-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const copy = join(cwd, '.agents/skills/review-check')

  if (add) {
    success(
      cwd,
      'skill',
      'add',
      './.agents/skills/review-check/nested',
      '--host',
      'codex',
    )
  }

  return { cwd, copy, source: join(copy, 'nested/SKILL.md') }
}

export const sourceNote =
  'This folder holds the source of the selected skill "nested-check". Leave it in place.'
