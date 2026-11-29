import { join } from 'node:path'
import {
  cpSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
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
    const { run, success, copy, guidance, pinElsewhere } = movedPack()
    pinElsewhere()
    expect(readFileSync(guidance, 'utf8')).toContain('Council rules 1.0.0')

    // Doctor reads the 1.0.0 descriptor as sync does, so it finds no edit.
    const diagnosis = run(['doctor'])
    expect(diagnosis.stdout).not.toContain('.atlas-skill.json')

    expect(success(['sync'])).toContain(`update: ${shownPath(copy)}`)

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

// The update replaces Atlas's files only with local proof. A copy of the
// 1.0.0 folder that this machine's install record does not name, as a copy
// or a restore from a backup leaves it, stays as it is.
homeTest(
  'sync keeps a moved pack skill copy that Atlas did not create here and still writes guidance',
  () => {
    const { run, copy, guidance, pinElsewhere } = movedPack()
    pinElsewhere()
    const restored = join(fixture(), 'restored')
    cpSync(copy, restored, { recursive: true })
    rmSync(copy, { recursive: true })
    cpSync(restored, copy, { recursive: true })

    const result = run(['sync'])
    expect(result.code).toBe(1)

    expect(result.stderr).toMatch(
      /Atlas did not record publishing or adopting .+council\. Move the existing skill aside before installing this version\./,
    )

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(
      skillText('1.0.0'),
    )

    expect(result.stdout).toMatch(/^Wrote .*CLAUDE\.md/m)
    expect(readFileSync(guidance, 'utf8')).toContain('Council rules 1.1.0')
  },
)

homeTest(
  'a skill that cannot sync leaves the guidance sync to finish and exits 1',
  () => {
    const { run, home, guidance } = movedPack()
    const selections = join(home, '.atlas/atlas.skills.json')

    writeFileSync(
      selections,
      readFileSync(selections, 'utf8').replace(
        'council@1.0.0',
        'council@1.1.0',
      ),
    )

    put(join(home, '.atlas/rules/personal.md'), '# A new personal rule\n')

    const result = run(['sync'])
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      'Missing or stale lock for skill "council". Rerun atlas skill add with its pinned source.',
    )

    expect(result.stdout).toMatch(/^Wrote .*CLAUDE\.md/m)
    expect(readFileSync(guidance, 'utf8')).toContain('# A new personal rule')
  },
)

// A skill that fails still reserves its recorded copy, so guidance never
// writes through a link into it.
homeTest(
  'a skill that cannot sync still stops guidance that leads into its copy',
  () => {
    const { run, home, copy, guidance } = movedPack()
    const selections = join(home, '.atlas/atlas.skills.json')

    writeFileSync(
      selections,
      readFileSync(selections, 'utf8').replace(
        'council@1.0.0',
        'council@1.1.0',
      ),
    )

    rmSync(guidance)
    symlinkSync(join(copy, 'SKILL.md'), guidance)

    const result = run(['sync'])
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Multiple planned destinations')

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(
      skillText('1.0.0'),
    )
  },
)

// A pack removal saves atlas.json before skills sync, so a skill that fails
// leaves the pack removed and the guidance written. A second removal finds
// no pack, so the error says to run sync once the skill is fixed.
homeTest(
  'a pack removal with a skill that cannot sync says to finish with sync',
  () => {
    const { run, home, guidance } = movedPack()
    const selections = join(home, '.atlas/atlas.skills.json')
    const selected = readFileSync(selections, 'utf8')

    writeFileSync(
      selections,
      selected.replace('council@1.0.0', 'council@1.1.0'),
    )

    const removed = run(['remove', 'personal/council'])
    expect(removed.code).toBe(1)

    expect(removed.stderr).toContain(
      'Missing or stale lock for skill "council". Rerun atlas skill add with its pinned source. Atlas removed the pack and wrote the guidance. Fix the skill. Then run atlas sync to finish.',
    )

    expect(removed.stdout).toContain(
      'Removed personal/council and synced guidance.',
    )

    expect(readFileSync(guidance, 'utf8')).not.toContain('Council rules')

    expect(
      JSON.parse(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).packs,
    ).toEqual({})

    expect(run(['remove', 'personal/council']).stderr).toContain(
      'Pack "personal/council" is not selected.',
    )

    writeFileSync(selections, selected)
    expect(run(['sync']).code).toBe(0)
  },
)
