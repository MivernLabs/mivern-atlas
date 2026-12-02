import { dirname, join, resolve, sep } from 'node:path'
import {
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { type DiskCase, diskCase, pathValue } from '../../src/files/index.ts'
import {
  folderCaseKey,
  hostFolders,
  leftoverStaging,
} from '../../src/skills/retirement/index.ts'
import { type JournalStaging } from '../../src/skills/journal-records.ts'
import { type Diagnostic } from '../../src/project/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const id = '0a1b2c3d-0000-4000-8000-000000000001'
const stage = `.atlas-staging-review-check.${id}`

// Absolute paths in this platform's form, for keys built without a disk.
const home = resolve('/home')
const project = resolve('/project')

// A case rule for each folder by its path, and the rule of a folder that
// ignores case, as on Windows, for every other folder.
function rules(byFolder: Record<string, DiskCase>) {
  return (folder: string): DiskCase => byFolder[folder] ?? 'kept'
}

// A home that reads case holds Stage and stage, and each holds a skills
// folder that ignores case. The two staging folders are two folders.
test('a staging key keeps names apart in a folder that reads case', () => {
  const key = folderCaseKey(home, rules({ [home]: 'sensitive' }))

  expect(key(join(home, 'Stage/skills', stage))).not.toBe(
    key(join(home, 'stage/skills', stage)),
  )

  expect(key(join(home, 'Stage/Skills', stage))).toBe(
    key(join(home, 'Stage/skills', stage)),
  )
})

// The project root and .agents ignore case, and .agents/skills reads case.
// A journal spells the staging path with .Agents/Skills, and doctor scans
// .agents/skills, so both paths name one staging folder.
test('a staging key folds names in folders that ignore case', () => {
  const key = folderCaseKey(
    project,
    rules({
      [join(project, '.Agents/Skills')]: 'sensitive',
      [join(project, '.agents/skills')]: 'sensitive',
    }),
  )

  expect(key(join(project, '.Agents/Skills', stage))).toBe(
    key(join(project, '.agents/skills', stage)),
  )

  expect(key(join(project, '.agents/skills', stage.toUpperCase()))).not.toBe(
    key(join(project, '.agents/skills', stage)),
  )

  // linkTarget finds a folder inside another by the prefix of its key.
  const folder = join(project, '.agents/skills', stage)

  expect(key(join(project, '.Agents/Skills', stage, 'previous'))).toBe(
    key(folder) + sep + 'previous',
  )
})

// Folding a name reads the case rule of the folder that holds it, which
// lists that folder. A path at or above the scope folder, or outside it,
// stays exact, so doctor reads the rule of no folder above the scope folder.
test('a staging key reads no case rule at or above the scope folder', () => {
  const asked: string[] = []

  const key = folderCaseKey(project, (folder) => {
    asked.push(folder)

    return 'kept'
  })

  const outside = resolve('/elsewhere/Skills', stage)

  expect(key(join(project, '.Agents/Skills', stage))).toBe(
    key(join(project, '.agents/skills', stage)),
  )

  expect(key(project)).toBe(project)
  expect(key(dirname(project))).toBe(dirname(project))
  expect(key(outside)).toBe(outside)
  expect(key(outside)).not.toBe(key(outside.toLowerCase()))
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.filter((folder) => !folder.startsWith(project))).toEqual([])
})

// A diagnostic message as the text that doctor prints.
function messageText(message: Diagnostic['message']): string {
  return [message]
    .flat()
    .map((part) =>
      typeof part === 'string' ? part : 'text' in part ? part.text : '',
    )
    .join('')
}

// A journal that recorded its staging folder under base.
function recorded(root: string, base: string): JournalStaging {
  return {
    record: join(root, '.atlas/skill-transactions', `${id}.json`),
    kind: 'install',
    action: 'recover',
    destination: join(root, base, 'review-check'),
    transaction: {
      name: 'review-check',
      route: {
        requested: '.agents/skills/review-check',
        destination: `${base}/review-check`,
      },
      staging: `${base}/${stage}`,
      backup: `${base}/${stage}/previous`,
      identity: 'recorded',
    },
  }
}

// Whether the disk that holds the test folders ignores letter case.
function ignoresCase() {
  const folder = directory('atlas-staging-folder-keys-')
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// The project root reads case and holds Stage and stage, and each holds a
// skills folder that ignores case with a staging folder of the same name.
// Doctor reports each staging folder, as main does.
test.skipIf(ignoresCase())(
  'doctor reports two staging folders whose paths differ in a folder that reads case',
  () => {
    const root = pathValue(directory('atlas-staging-folder-keys-'))
    const bases = ['Stage/skills', 'stage/skills']

    for (const base of bases)
      mkdirSync(join(root.resolved, base, stage), { recursive: true })

    const lines = leftoverStaging({
      root,
      scope: 'project',
      bases: bases.map((base) => join(root.written, base)),
      folders: hostFolders(root, 'project'),
      journals: new Map([
        [
          join(root.resolved, 'Stage/skills', stage),
          recorded(root.resolved, 'Stage/skills'),
        ],
      ]),
      records: new Map([[id, recorded(root.resolved, 'Stage/skills')]]),
      unreadable: new Map(),
      syncStops: false,
      flags: '',
      label: (file) => file,
      pathCase: rules({ [root.resolved]: 'sensitive' }),
    }).map(({ message }) => messageText(message))

    expect(lines).toHaveLength(2)
    expect(lines.join('\n')).toContain('to recover it.')
    expect(lines.join('\n')).toContain('left from an interrupted run')
  },
)

// Whether resolving a path on this disk gives the disk's spelling, as on
// macOS. Doctor then finds the scanned folder from the journal's path
// whatever the case rule says.
function resolvesCase() {
  const folder = directory('atlas-staging-folder-keys-')
  writeFileSync(join(folder, 'probe'), '')

  return diskCase(folder) === 'resolved'
}

// The project root and .agents ignore case, and .agents/skills reads case.
// A journal recorded its staging folder through .Agents/Skills, and doctor
// scans .agents/skills. Sync recovers that folder, so doctor prints no
// command that deletes it.
test.skipIf(resolvesCase())(
  'doctor matches a staging path whose folders ignore case above a folder that reads case',
  () => {
    const root = pathValue(directory('atlas-staging-folder-keys-'))
    mkdirSync(join(root.resolved, '.agents/skills', stage), { recursive: true })

    const lines = leftoverStaging({
      root,
      scope: 'project',
      bases: [join(root.written, '.agents/skills')],
      folders: hostFolders(root, 'project'),
      journals: new Map([
        [
          join(root.resolved, '.Agents/Skills', stage),
          recorded(root.resolved, '.Agents/Skills'),
        ],
      ]),
      records: new Map([[id, recorded(root.resolved, '.Agents/Skills')]]),
      unreadable: new Map(),
      syncStops: false,
      flags: '',
      label: (file) => file,
      pathCase: rules({
        [join(root.resolved, '.Agents/Skills')]: 'sensitive',
        [join(root.resolved, '.agents/skills')]: 'sensitive',
      }),
    }).map(({ message }) => messageText(message))

    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('to recover it.')
    expect(lines[0]).not.toContain('rm -r')
    expect(lines[0]).not.toContain('Remove-Item')
  },
)

// A journal's staging path is a link to a folder outside the project, so
// doctor compares that folder with the scanned ones. Doctor reads the case
// rule of the project folder and folders inside it, and of no other folder.
test.skipIf(process.platform === 'win32')(
  'doctor reads no case rule above the scope folder',
  () => {
    const root = pathValue(directory('atlas-staging-folder-keys-'))
    const outside = realpathSync(directory('atlas-staging-folder-keys-'))
    const base = join(root.resolved, '.agents/skills')
    mkdirSync(join(base, `${stage}-other`), { recursive: true })
    symlinkSync(outside, join(base, stage), 'dir')
    const asked: string[] = []

    leftoverStaging({
      root,
      scope: 'project',
      bases: [join(root.written, '.agents/skills')],
      folders: hostFolders(root, 'project'),
      journals: new Map([
        [join(base, stage), recorded(root.resolved, '.agents/skills')],
      ]),
      records: new Map([[id, recorded(root.resolved, '.agents/skills')]]),
      unreadable: new Map(),
      syncStops: false,
      flags: '',
      label: (file) => file,
      pathCase: (folder) => {
        asked.push(folder)

        return 'kept'
      },
    })

    expect(asked.length).toBeGreaterThan(0)

    const outer = asked.filter(
      (folder) =>
        folder !== root.resolved && !folder.startsWith(root.resolved + sep),
    )

    expect(outer).toEqual([])
  },
)
