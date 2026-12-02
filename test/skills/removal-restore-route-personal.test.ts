import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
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

test.each(['linked', 'dangling', 'plain'] as const)(
  'a personal removal keeps its record while the recorded host folder is missing (%s)',
  (kind) => {
    const { cwd, home, scope, claude, skills } = personalCopy(
      undefined,
      kind === 'plain' ? 'plain' : 'linked',
    )

    const guidance = join(home, '.claude/CLAUDE.md')
    const records = join(home, '.atlas/skill-removals')
    const [record] = readdirSync(records)
    const journal = join(records, record!)
    const recorded = readFileSync(journal)

    const stage = readdirSync(skills).find((name) =>
      name.startsWith('.atlas-staging-'),
    )!

    const saved = join(home, 'skills-aside')
    const staged = readFileSync(join(skills, stage, 'previous/SKILL.md'))
    rmSync(guidance)
    renameSync(skills, saved)
    const stagedAside = join(saved, stage, 'previous/SKILL.md')

    if (kind === 'dangling')
      symlinkSync(join(home, 'unmounted-skills'), skills, 'dir')

    const destination = shownPath(join(claude, 'review-check'))
    const target = shownPath(skills)
    const rerun = `Then run atlas sync --scope user --home ${shellArgument(home)}.`
    let message: string

    if (kind === 'plain') {
      message = `The recorded host folder ${target} of an interrupted removal is missing. It may hold the staged skill copy. Put the folder back.`
    } else if (kind === 'dangling') {
      message = `Skill destination "${destination}" of an interrupted removal leads through the link ${target}. ${why} Replace the link with the original folder.`
    } else {
      message = `Skill destination "${destination}" of an interrupted removal uses a link that still names its recorded target. The recorded target folder ${target} is missing. Put it back.`
    }

    expectStops(cwd, scope, `${message} ${rerun}`)

    expect(existsSync(guidance)).toBe(false)
    expect(existsSync(skills)).toBe(false)
    expect(readFileSync(journal)).toEqual(recorded)
    expect(readFileSync(stagedAside)).toEqual(staged)

    if (kind === 'dangling') rmSync(skills)

    renameSync(saved, skills)
    const copy = join(skills, 'review-check')
    expectRestored(cwd, scope, copy)
    expect(readFileSync(join(copy, 'SKILL.md'))).toEqual(staged)
    expect(existsSync(guidance)).toBe(true)
    expect(readdirSync(records)).toEqual([])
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
