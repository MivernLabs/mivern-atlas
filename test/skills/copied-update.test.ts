import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import {
  paste as pastePosix,
  pastePowerShell,
  powerShellTimeout,
} from '../git/delete-command/support.ts'

const { test, directory } = homesSupport
const { fixture, localSkill, run, instructions, interrupt } = skillsSupport

const paste = (command: string, cwd: string) =>
  process.platform === 'win32'
    ? pastePowerShell(command, cwd)
    : pastePosix(command, cwd)

// An update that stopped after it moved the old copy into staging/previous
// leaves that copy there. In a copy of the project, or on a volume that a
// remount gave a new device number, the staging folder is not the one the
// journal recorded. Sync then drops the journal and keeps the staging folder,
// and its advice says that previous holds the old copy and how to move it
// back, before it says how to delete the staging folder.
test(
  'sync says how to restore the previous copy from a staging folder it cannot prove it created',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    interrupt(
      cwd,
      `installSkill(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
        exchange: () => false,
        rename(from, to) {
          require("node:fs").renameSync(from, to);
          if (require("node:path").basename(to) === "previous") process.exit(75);
        },
      })`,
    )

    const copied = join(directory('atlas-copied-'), 'copy')
    cpSync(cwd, copied, { recursive: true, verbatimSymlinks: true })
    writeFileSync(join(copied, 'review-check/SKILL.md'), instructions)
    const base = join(copied, '.agents/skills')

    const [stage] = readdirSync(base).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()
    const staging = join(base, stage!)
    const previous = join(staging, 'previous')
    const copy = join(base, 'review-check')
    const restore = folderMoveCommand(previous, copy)
    const remove = folderDeleteCommand(staging)

    const sync = run(copied, 'sync')
    expect(sync.stderr).toBe('')
    expect(sync.code).toBe(0)

    expect(sync.stdout).toContain(
      `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nIts "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted command.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${restore}\nTo delete the staging folder, run:\n  ${remove}\n`,
    )

    // Sync installed the locked version at the copy's path, so the user
    // moves it aside before restoring the previous copy.
    expect(existsSync(copy)).toBe(true)
    renameSync(copy, join(copied, 'installed-by-sync'))
    paste(restore, copied)
    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(existsSync(previous)).toBe(false)
    paste(remove, copied)
    expect(existsSync(staging)).toBe(false)
  },
  powerShellTimeout,
)
