import {
  appendFileSync,
  chmodSync,
  renameSync,
  statSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { pathValue, readStateText, writePath } from '../../src/files/index.ts'
import {
  createProject,
  syncProject,
  type Diagnostic,
} from '../../src/project/index.ts'
import {
  manifestLocation,
  rawManifest,
  snapshotPickerManifest,
} from '../../src/project/manifest-file.ts'
import { writePlan } from '../../src/project/write-plan.ts'
import { localPackFolder } from '../../src/skills/load.ts'
import { ProtectedSkillPaths } from '../../src/skills/protected-paths.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import { transactionRecords } from '../../src/skills/transactions/index.ts'
import {
  childEnvironment,
  homesSupport,
  personalProfileSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { directory, test } = homesSupport
const { cli, put } = personalProfileSupport
const { localSkill } = skillsSupport
const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0

const journal = '00000000-0000-4000-8000-000000000000.json'
const abandonedLock = `.atlas-write-lock-${journal.slice(0, -5)}`

const cases = [
  ['user', '.atlas/skill-installs.json'],
  ['user', '.atlas/.gitignore'],
  ['user', `.atlas/skill-transactions/${journal}`],
  ['user', `.atlas/skill-removals/${journal}`],
  ['user', '.atlas', 'directory'],
  ['user', '.atlas/cache', 'directory'],
  ['user', '.atlas/skill-cache', 'directory'],
  ['project', '.atlas', 'directory'],
  ['project', '.atlas/atlas.json'],
  ['user', '.atlas/atlas.skills.json'],
  ['user', '.atlas/atlas.skills.lock.json'],
  ['user', '.atlas/atlas.json'],
  ['user', '.atlas/atlas.lock.json'],
  ['project', '.atlas/skill-installs.json'],
  ['project', 'atlas.json'],
  ['project', 'atlas.lock.json'],
  ['project', 'atlas.skills.json'],
  ['project', 'atlas.skills.lock.json'],
  ['project', '.atlas/scope-installs.json'],
  ['user', '.atlas/rules/personal.md'],
  ['project', '.atlas/rules/project.md'],
  ['project', '.atlas/scopes/web/web.md'],
  ['project', '.atlas/scopes/web/nested-unreadable', 'directory'],
  ['project', '.atlas/.gitignore'],
  ['project', `.atlas/skill-transactions/${journal}`],
  ['project', `.atlas/skill-removals/${journal}`],
  ['user', '.atlas/skill-transactions', 'directory'],
  ['user', '.atlas/skill-removals', 'directory'],
  ['project', '.atlas/skill-transactions', 'directory'],
  ['project', '.atlas/skill-removals', 'directory'],
  ['user', '.atlas/skill-transactions', 'directory', 0o444],
  ['project', '.atlas/skill-transactions', 'directory', 0o600],
] as const

for (const [scope, file, kind, mode] of cases) {
  test.skipIf(skipPermissions)(
    `${scope} sync and doctor report denied reads of ${file} at mode ${(mode ?? 0).toString(8)}`,
    () => {
      const cwd = directory('atlas-project-')
      const home = directory('atlas-home-')
      const args = scope === 'user' ? ['--scope', 'user', '--home', home] : []
      const root = scope === 'user' ? home : cwd

      const run = runner(cwd, home, args)
      const path = join(root, file)

      expect(run('init').code).toBe(0)
      localSkill(cwd)

      expect(
        run('skill', 'add', './review-check', '--host', 'codex').code,
      ).toBe(0)

      const scopedRule = file.startsWith('.atlas/scopes/')
      const rule = scopedRule || file.startsWith('.atlas/rules/')

      if (file === '.atlas/scope-installs.json' || scopedRule) {
        mkdirSync(join(cwd, 'web'))
        expect(run('add', 'core', '--path', 'web').code).toBe(0)
      }

      if (file === '.atlas/atlas.json' && scope === 'project') {
        renameSync(join(root, 'atlas.json'), path)
      } else if (kind === 'directory') {
        mkdirSync(path, { recursive: true })

        if (file.startsWith('.atlas/skill-') && file !== '.atlas/skill-cache') {
          put(join(path, journal), '{}')
        }
      } else if (file.endsWith(journal)) {
        put(path, '{}')
      } else if (scopedRule) {
        put(path, '# Web rules\n')
      }

      appendFileSync(
        join(
          root,
          '.atlas/rules',
          scope === 'user' ? 'personal.md' : 'project.md',
        ),
        '\nNew guidance.\n',
      )

      // Sync would remove this abandoned lock folder if it took a write lock.
      mkdirSync(join(root, '.atlas', abandonedLock))

      const before = snapshot(root)
      const message = deniedRead(path, kind)

      withMode(path, mode ?? 0, () => {
        const sync = run('sync')
        expect(sync.code).toBe(1)
        expect(sync.stderr).toContain(message)
        expect(sync.stderr).not.toContain('Report this error')

        if (rule) {
          const preview = run('sync', '--dry-run')
          expect(preview.code).toBe(1)
          expect(preview.stderr).toBe(sync.stderr)
        }

        const doctor = run('doctor')
        expect(doctor.code).toBe(1)
        expect(doctor.stdout).toContain(message)
        expect(doctor.stdout).not.toContain('Repair the linked destination')
      })

      expect(snapshot(root)).toEqual(before)
    },
  )
}

for (const file of ['atlas.json', 'atlas.lock.json']) {
  test.skipIf(skipPermissions)(
    `doctor reports an unreadable ${file} on its own row`,
    () => {
      const cwd = directory('atlas-project-')
      const home = directory('atlas-home-')
      const run = runner(cwd, home, [])
      const path = join(cwd, file)
      expect(run('init').code).toBe(0)

      withoutAccess(path, () => {
        const doctor = run('doctor', '--json')
        expect(doctor.code).toBe(1)
        const rows = JSON.parse(doctor.stdout) as Diagnostic[]

        expect(rows.filter(({ level }) => level === 'fail')).toEqual([
          { ok: false, level: 'fail', file, message: deniedRead(path) },
        ])

        if (file === 'atlas.lock.json') {
          for (const checked of ['atlas.json', 'AGENTS.md'])
            expect(rows).toContainEqual(
              expect.objectContaining({ file: checked, level: 'ok' }),
            )
        }
      })
    },
  )
}

test.each(['normal', 'picker'] as const)(
  'the %s manifest read rejects an invalid UTF-8 byte in an atlas.json source path',
  (mode) => {
    const cwd = directory('atlas-project-')
    const context = createProject(cwd)
    const location = manifestLocation(context)

    const bytes = Buffer.from(
      '{"schema":2,"packs":{},"sources":{"local":"./ab!cd"}}',
    )

    bytes[bytes.indexOf('!')] = 0xff
    writeFileSync(context.manifest, bytes)

    const read =
      mode === 'normal'
        ? () => rawManifest(context, location)
        : () => snapshotPickerManifest(context, location, 'atlas update -i')

    expect(read).toThrow('atlas.json is not valid JSON.')
  },
)

test.skipIf(skipPermissions)(
  'packs lists the catalog when the project lockfile is unreadable',
  () => {
    const cwd = directory('atlas-project-')
    const home = directory('atlas-home-')
    const run = runner(cwd, home, [])
    expect(run('init').code).toBe(0)

    withoutAccess(join(cwd, 'atlas.lock.json'), () => {
      const packs = run('packs')
      expect(packs.code).toBe(0)
      expect(packs.stdout).toContain('core')
    })
  },
)

test('sync and doctor keep the repair advice for a broken home link', () => {
  const cwd = directory('atlas-project-')
  const home = directory('atlas-home-')
  const link = join(home, 'linked-home')
  symlinkSync(join(home, 'missing'), link, 'dir')
  const run = runner(cwd, home, ['--scope', 'user', '--home', link])
  const message = 'Repair the linked destination before running Atlas.'

  const sync = run('sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run('doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(message)
})

test.skipIf(skipPermissions)('a denied lookup names the parent folder', () => {
  const home = directory('atlas-home-')
  const parent = join(home, '.atlas/skill-transactions')
  const path = join(parent, 'nested', journal)
  put(path, '{}')

  withMode(parent, 0o600, () => {
    expect(() => readStateText(path)).toThrow(deniedRead(parent, 'directory'))

    expect(() => writePath(home, path, true)).toThrow(
      deniedRead(parent, 'directory'),
    )
  })
})

test.skipIf(skipPermissions || process.platform !== 'darwin')(
  'a denied write destination keeps link advice only if the route has a link',
  () => {
    const home = directory('atlas-home-')
    const path = join(home, '.atlas/atlas.json')
    const link = join(home, 'profile-link')
    put(path, '{}')
    symlinkSync(join(home, '.atlas'), link, 'dir')

    withoutAccess(path, () => {
      expect(() => writePath(home, path, true)).toThrow(deniedRead(path))

      expect(() => writePath(home, join(link, 'atlas.json'), true)).toThrow(
        'Repair the linked destination before running Atlas.',
      )
    })
  },
)

test.skipIf(skipPermissions)(
  'journal enumeration reports denied search access directly',
  () => {
    const cwd = directory('atlas-project-')
    const path = join(cwd, '.atlas/skill-transactions')
    put(join(path, journal), '{}')
    const root = pathValue(cwd)

    withMode(path, 0o444, () => {
      expect(() => transactionRecords(root, 'project')).toThrow(
        deniedRead(path, 'directory'),
      )
    })
  },
)

test.skipIf(skipPermissions)(
  'guidance planning reports denied reads of the project lock and manifest',
  () => {
    const cwd = directory('atlas-project-')
    const context = createProject(cwd)
    const location = { path: context.manifest, label: 'atlas.json' }
    const manifest = { schema: 1 as const, packs: {} }
    const skillPaths = new ProtectedSkillPaths([], [])
    put(context.lockfile, '{}')
    put(context.manifest, JSON.stringify(manifest))

    for (const path of [context.lockfile, context.manifest]) {
      withoutAccess(path, () => {
        expect(() =>
          writePlan(context, location, manifest, { packs: {} }, { skillPaths }),
        ).toThrow(deniedRead(path))
      })
    }
  },
)

test.skipIf(skipPermissions)(
  'publishing reports a denied state read after planning',
  () => {
    const cwd = directory('atlas-project-')
    const context = createProject(cwd)
    const location = { path: context.manifest, label: 'atlas.json' }
    const manifest = { schema: 1 as const, packs: {} }
    const skillPaths = new ProtectedSkillPaths([], [])
    put(context.manifest, JSON.stringify(manifest))
    put(context.lockfile, '{}')

    const plan = writePlan(
      context,
      location,
      manifest,
      { packs: {} },
      { skillPaths },
    )

    withoutAccess(context.lockfile, () => {
      expect(() => plan.apply()).toThrow(deniedRead(context.lockfile))
    })
  },
)

test.skipIf(skipPermissions)(
  'state writes and skill source lookup report denied reads',
  () => {
    const cwd = directory('atlas-project-')
    const lock = join(cwd, 'atlas.skills.lock.json')
    const manifest = join(cwd, 'atlas.json')
    const ledger = new SkillState(pathValue(cwd), 'project')
    put(lock, '{}')
    put(manifest, '{}')

    withoutAccess(lock, () => {
      expect(() =>
        ledger.writePins({
          selections: {},
          pins: {},
          installs: {},
          lockRoutes: {},
        }),
      ).toThrow(deniedRead(lock))
    })

    withoutAccess(manifest, () => {
      expect(() => localPackFolder(cwd, 'local/review')).toThrow(
        deniedRead(manifest),
      )
    })
  },
)

test.skipIf(skipPermissions)(
  'project skill source lookup names the unsearchable legacy manifest folder',
  () => {
    const cwd = directory('atlas-project-')
    const path = join(cwd, '.atlas')
    put(join(path, 'atlas.json'), '{}')

    withoutAccess(path, () => {
      expect(() => localPackFolder(cwd, 'local/review')).toThrow(
        deniedRead(path, 'directory'),
      )
    })
  },
)

test.skipIf(skipPermissions)(
  'doctor reports an unsearchable .atlas once',
  () => {
    const cwd = directory('atlas-project-')
    const home = directory('atlas-home-')
    const path = join(cwd, '.atlas')
    const run = runner(cwd, home, [])
    expect(run('init').code).toBe(0)

    withoutAccess(path, () => {
      const doctor = run('doctor', '--json')
      expect(doctor.code).toBe(1)

      // Sync stops on .atlas first. The legacy guidance row repeats that
      // cause, and sync passes it once .atlas is readable, so doctor drops it.
      const rows: {
        ok: boolean
        level: string
        file: string
        message: string
      }[] = JSON.parse(doctor.stdout)

      expect(rows).toContainEqual({
        ok: false,
        level: 'fail',
        file: '.atlas',
        message: deniedRead(path, 'directory'),
      })

      const repeats = rows.filter(
        ({ file, message }) =>
          file !== '.atlas' && message.includes(deniedRead(path, 'directory')),
      )

      expect(repeats).toEqual([])
    })
  },
)

test.skipIf(skipPermissions)(
  'personal sync and doctor name unreadable rules folders',
  () => {
    const cwd = directory('atlas-project-')
    const home = directory('atlas-home-')
    const path = join(home, '.atlas/rules')
    const run = runner(cwd, home, ['--scope', 'user', '--home', home])
    expect(run('init').code).toBe(0)

    withoutAccess(path, () => {
      const sync = run('sync')
      const preview = run('sync', '--dry-run')
      const doctor = run('doctor')
      expect(sync.code).toBe(1)
      expect(preview.code).toBe(1)
      expect(doctor.code).toBe(1)
      expect(sync.stderr).toContain(deniedRead(path, 'directory'))
      expect(preview.stderr).toBe(sync.stderr)
      expect(doctor.stdout).toContain(deniedRead(path, 'directory'))
      expect(sync.stderr).not.toContain('Report this error')
    })
  },
)

test.skipIf(skipPermissions)(
  'remove reports a denied personal rule read before taking a write lock',
  () => {
    const cwd = directory('atlas-project-')
    const home = directory('atlas-home-')
    const path = join(home, '.atlas/rules/personal.md')
    const run = runner(cwd, home, ['--scope', 'user', '--home', home])
    expect(run('init').code).toBe(0)
    expect(run('add', 'core').code).toBe(0)

    mkdirSync(join(home, '.atlas', abandonedLock))
    const before = snapshot(home)

    withoutAccess(path, () => {
      const remove = run('remove', 'core')
      expect(remove.code).toBe(1)
      expect(remove.stderr).toContain(deniedRead(path))
      expect(remove.stderr).not.toContain('Report this error')
    })

    expect(snapshot(home)).toEqual(before)
  },
)

test.skipIf(skipPermissions)(
  'sync reports a rule file that becomes unreadable after the pre-lock check',
  async () => {
    const cwd = directory('atlas-project-')
    const home = directory('atlas-home-')
    const run = runner(cwd, home, [])
    const path = join(cwd, '.atlas/rules/project.md')
    expect(run('init').code).toBe(0)
    appendFileSync(path, '\nNew guidance.\n')
    const before = snapshot(cwd)
    const mode = statSync(path).mode & 0o7777

    mkdirSync(join(cwd, '.atlas', abandonedLock))

    // Sync has checked the rules when it yields to prepare selected skills.
    const sync = syncProject(createProject(cwd, 'project', home))
    chmodSync(path, 0)

    try {
      await expect(sync).rejects.toThrow(deniedRead(path))
    } finally {
      chmodSync(path, mode)
    }

    expect(snapshot(cwd)).toEqual(before)
  },
)

for (const [scope, mode] of [
  ['user', 0],
  ['user', 0o444],
  ['project', 0],
  ['project', 0o444],
] as const) {
  test.skipIf(skipPermissions)(
    `${scope} init names the rules folder at mode ${mode.toString(8)}`,
    () => {
      const cwd = directory('atlas-project-')
      const home = directory('atlas-home-')
      const args = scope === 'user' ? ['--scope', 'user', '--home', home] : []
      const root = scope === 'user' ? home : cwd
      const run = runner(cwd, home, args)
      const path = join(root, '.atlas/rules')
      expect(run('init').code).toBe(0)
      const before = snapshot(root)

      withMode(path, mode, () => {
        const init = run('init')
        expect(init.code).toBe(1)
        expect(init.stderr).toContain(deniedRead(path, 'directory'))
        expect(init.stderr).not.toContain('Report this error')
      })

      expect(snapshot(root)).toEqual(before)
    },
  )
}

function deniedRead(path: string, kind?: 'directory') {
  const access = kind === 'directory' ? 'read and search' : 'read'

  return `Atlas cannot read ${shownPath(path)}. Give your account ${access} access to it, then rerun the command.`
}

function withMode(path: string, mode: number, body: () => void) {
  const original = statSync(path).mode & 0o7777
  chmodSync(path, mode)

  try {
    body()
  } finally {
    chmodSync(path, original)
  }
}

function runner(cwd: string, home: string, args: string[]) {
  return (...command: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...command, ...args], {
      cwd,
      env: childEnvironment({
        HOME: home,
        USERPROFILE: home,
        PATH: '',
        CODEX_HOME: '',
        COPILOT_HOME: '',
        NO_COLOR: '1',
        ATLAS_DEBUG: '0',
      }),
    })

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }
}

function snapshot(root: string) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const path = join(entry.parentPath, entry.name)

      return [
        path,
        entry.isFile() ? readFileSync(path).toString('base64') : null,
      ]
    })
    .sort(([first], [second]) => String(first).localeCompare(String(second)))
}
