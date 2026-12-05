import { join, relative } from 'node:path'
import {
  cpSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  personalProfileSupport,
  homesSupport,
  shownPath,
} from '../support/index.ts'

const { fixture, homeFixture, runner, put } = personalProfileSupport
const { homeTest } = homesSupport

const skillText = (version: string) =>
  `---\nname: council\ndescription: Council ${version}.\n---\n\nCouncil ${version} body.\n`

// A personal profile whose local pack keeps the council skill at
// skills/council in 1.0.0 and at skills-1.1.0/council in 1.1.0, as the pack
// guide's advice to give changed resources new paths leads to.
function movedPack() {
  const cwd = fixture()
  const home = homeFixture()
  mkdirSync(join(home, '.claude'))
  const run = runner(cwd, home)

  const success = (args: string[]) => {
    const result = run(args)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)

    return result.stdout
  }

  success(['init'])
  const pack = join(home, '.atlas/packs/council')

  const version = (number: string, folder: string) => {
    put(
      join(pack, `${number}.json`),
      JSON.stringify({
        schema: 1,
        name: 'council',
        version: number,
        resources: [
          { kind: 'instructions', path: `${number}.md` },
          { kind: 'skill', path: `${folder}/council` },
        ],
      }),
    )

    put(join(pack, `${number}.md`), `# Council rules ${number}\n`)
    put(join(pack, folder, 'council/SKILL.md'), skillText(number))
  }

  version('1.0.0', 'skills')
  success(['source', 'add', 'personal', join(home, '.atlas/packs')])
  success(['add', 'personal/council@1.0.0'])
  success(['skill', 'add', 'personal/council@1.0.0'])
  version('1.1.0', 'skills-1.1.0')

  const copy = join(home, '.claude/skills/council')
  const guidance = join(home, '.claude/CLAUDE.md')
  const installs = join(home, '.atlas/skill-installs.json')

  // Pins 1.1.0 as a pull of the profile from another machine does: the
  // profile files name 1.1.0, while this machine keeps its 1.0.0 copy, its
  // install record and its guidance. A rename keeps the copy's identity.
  const pinElsewhere = () => {
    const aside = join(fixture(), 'aside')
    mkdirSync(aside)
    renameSync(copy, join(aside, 'copy'))
    renameSync(installs, join(aside, 'installs.json'))
    success(['skill', 'add', 'personal/council@1.1.0'])
    rmSync(copy, { recursive: true })
    renameSync(join(aside, 'copy'), copy)
    renameSync(join(aside, 'installs.json'), installs)
    const previous = readFileSync(guidance)
    success(['update'])
    writeFileSync(guidance, previous)
  }

  return { run, success, home, copy, guidance, pinElsewhere }
}

homeTest(
  'sync updates a pack skill copy in place when the skill folder moved between versions',
  () => {
    const { run, success, home, copy, guidance, pinElsewhere } = movedPack()
    pinElsewhere()
    expect(readFileSync(guidance, 'utf8')).toContain('Council rules 1.0.0')

    // Doctor reads the 1.0.0 descriptor as sync does, so it finds no edit.
    const diagnosis = run(['doctor'])
    expect(diagnosis.stdout).not.toContain('.atlas-skill.json')

    expect(success(['sync'])).toContain(
      `update: ~/${relative(home, copy).replaceAll('\\', '/')}`,
    )

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(
      skillText('1.1.0'),
    )

    expect(
      JSON.parse(readFileSync(join(copy, '.atlas-skill.json'), 'utf8')),
    ).toMatchObject({
      source: 'catalog:.atlas/packs:council/skills-1.1.0/council',
      revision: '1.1.0',
    })

    expect(readFileSync(guidance, 'utf8')).toContain('Council rules 1.1.0')
    success(['doctor'])
  },
)

homeTest(
  'sync, doctor and skill remove name a Latin-1 descriptor for an earlier pack skill',
  () => {
    const { run, home, copy, pinElsewhere } = movedPack()
    pinElsewhere()

    const path = realpathSync(join(home, '.atlas/packs/council/1.0.0.json'))
    const descriptor = JSON.parse(readFileSync(path, 'utf8'))
    descriptor.description = 'Café'
    writeFileSync(path, Buffer.from(JSON.stringify(descriptor), 'latin1'))

    const message = `Cannot read ${shownPath(path)}. It is not valid UTF-8. Save it as UTF-8, then rerun the command.`
    const marker = join(copy, '.atlas-skill.json')
    const selection = join(home, '.atlas/atlas.skills.json')
    const previousMarker = readFileSync(marker)
    const previousSelection = readFileSync(selection)

    const sync = run(['sync'])
    expect(sync.stderr).toContain(message)
    expect(sync.code).toBe(1)

    const doctor = run(['doctor'])
    expect(doctor.stdout).toContain(message)
    expect(doctor.stdout).not.toContain('differs from the file Atlas writes')
    expect(doctor.code).toBe(1)

    const remove = run(['skill', 'remove', 'council'])
    expect(remove.stderr).toContain(message)
    expect(remove.code).toBe(1)

    expect(readFileSync(marker)).toEqual(previousMarker)
    expect(readFileSync(selection)).toEqual(previousSelection)
  },
)

// The update replaces Atlas's files only with local proof. A copy of the
// 1.0.0 folder that this machine's install record does not name, as a copy
// or a restore from a backup leaves it, stays as it is. Sync still writes
// the guidance of the new version, as #27 asks.
homeTest(
  'sync keeps a moved pack skill copy that Atlas did not create here and updates guidance',
  () => {
    const { run, home, copy, guidance, pinElsewhere } = movedPack()
    pinElsewhere()
    const restored = join(fixture(), 'restored')
    cpSync(copy, restored, { recursive: true })
    rmSync(copy, { recursive: true })
    cpSync(restored, copy, { recursive: true })
    const installs = join(home, '.atlas/skill-installs.json')
    const records = readFileSync(installs)

    const result = run(['sync'])
    expect(result.code).toBe(1)

    expect(result.stderr).toMatch(
      /Skill "council" did not sync\. Atlas did not record publishing or adopting .+council\. Move the existing skill aside before installing this version\.\n {2}Atlas changed no skill in this run\.\n/,
    )

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(
      skillText('1.0.0'),
    )

    expect(readFileSync(installs)).toEqual(records)
    expect(readFileSync(guidance, 'utf8')).toContain('Council rules 1.1.0')
  },
)
