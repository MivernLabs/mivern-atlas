import { join } from 'node:path'
import { mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  keptRemovalSupport,
  shellArgument,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport
const { why, personalCopy, expectStops, expectRestored } = keptRemovalSupport
const { run } = skillsSupport

// Root reads every folder, and Windows reports a denied folder through its
// own spelling checks, so the access case needs an ordinary user on macOS
// or Linux.
const deniedSkip = process.getuid?.() === 0 || process.platform === 'win32'

// ~/.claude/skills linked to ~/.agents/skills when the Claude removal
// started, and the user then pointed that link at another folder.
test.each(['existing', 'missing'])(
  'a personal removal names a host folder link whose new target is %s',
  (target) => {
    const { cwd, home, scope, agents, claude } = personalCopy()
    const other = join(home, 'other-skills')

    if (target === 'existing') mkdirSync(other)

    rmSync(claude)
    symlinkSync(other, claude, 'dir')

    expectStops(
      cwd,
      scope,
      `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(agents)}. ${why} Make the link lead to ${shownPath(agents)} again. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
    )

    rmSync(claude)
    symlinkSync(agents, claude, 'dir')
    expectRestored(cwd, scope, join(agents, 'review-check'))
  },
)

// The user replaced the ~/.claude/skills link with a plain folder. No link
// along the path explains the change, so Atlas names none.
test('a personal removal whose host folder link became a folder asks for the path back', () => {
  const { cwd, home, scope, agents, claude } = personalCopy()
  rmSync(claude)
  mkdirSync(claude)

  expectStops(
    cwd,
    scope,
    `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal no longer leads to the folder that the removal recorded. A link or folder along that path changed after the removal started. Recovery moves files only through the path the removal recorded, so every rerun stops here until that path is back as it was. Put each link and folder along that path back as it was when the removal started. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
  )

  rmSync(claude, { recursive: true })
  symlinkSync(agents, claude, 'dir')
  expectRestored(cwd, scope, join(agents, 'review-check'))
})

// ~/.claude lost search permission while its skills link still leads to
// the recorded folder. Atlas cannot tell where the route leads, so doctor
// gives sync's access message and never says the path changed.
test.skipIf(deniedSkip)(
  'a personal removal behind a folder Atlas cannot search keeps the access message',
  () => {
    const { cwd, home, scope, agents, claude } = personalCopy()

    const message = `Atlas cannot resolve skill path ${shownPath(join(claude, 'review-check'))} (EACCES). Give Atlas access to every folder along that path, then rerun.`

    withoutAccess(join(home, '.claude'), () => {
      const doctor = run(cwd, 'doctor', ...scope)

      expect(doctor.stdout).toContain(
        `Recorded skill removal stops atlas sync. ${message}`,
      )

      expect(doctor.stdout).not.toContain('changed after the removal started')
      expect(doctor.code).toBe(1)

      for (const command of [['sync', '--dry-run'], ['sync']]) {
        const result = run(cwd, ...command, ...scope)
        expect(result.stderr).toContain(message)
        expect(result.code).toBe(1)
      }
    })

    expectRestored(cwd, scope, join(agents, 'review-check'))
  },
)
