import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../../src/files/index.ts'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../../support/index.ts'
import {
  failedRows,
  targetFixture,
  namedSkill,
  syncCommand,
  syncFailure,
} from './helpers.ts'

const { test } = homesSupport
const { run, success } = skillsSupport

for (const scope of ['project', 'user'] as const) {
  const manifestPath = (root: string) =>
    join(scope === 'user' ? join(root, '.atlas') : root, 'atlas.skills.json')

  for (const blocker of [
    '.write-lock',
    '.skill-write-lock',
    'guidance',
    'receipts',
  ] as const) {
    const label =
      blocker === 'receipts' && scope === 'user'
        ? 'ignores unused scope receipts'
        : `checks ${blocker} before skill targets`

    test(`doctor ${label} in ${scope} scope`, () => {
      const { cwd, root, flags, label } = targetFixture(scope)
      const guidance = scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md'
      const lock = blocker === '.write-lock' || blocker === '.skill-write-lock'
      const receipts = blocker === 'receipts'
      const blocked = '.agents/skills/blocked-skill/SKILL.md'
      const copy = '.agents/skills/missing-skill/SKILL.md'

      const stopFile = lock
        ? `.atlas/${blocker}`
        : receipts
          ? '.atlas/scope-installs.json'
          : guidance

      if (receipts && scope === 'project') {
        mkdirSync(join(root, 'packages/web'), { recursive: true })
        success(cwd, 'add', 'core', '--path', 'packages/web')
      }

      for (const name of ['missing-skill', 'blocked-skill']) {
        namedSkill(cwd, name)
        success(cwd, 'skill', 'add', `./${name}`, '--host', 'codex', ...flags)

        renameSync(
          join(root, '.agents/skills', name),
          join(root, `${name}-aside`),
        )
      }

      mkdirSync(join(root, blocked, '..'))

      const stopPath = join(root, stopFile)

      const original =
        !lock && existsSync(stopPath)
          ? readFileSync(stopPath, 'utf8')
          : undefined

      if (!lock) {
        const content = receipts
          ? '{bad json'
          : original!.replace(
              '<!-- atlas:end -->',
              'Local edit\n<!-- atlas:end -->',
            )

        writeFileSync(stopPath, content)
      }

      const held = lock
        ? takeLock(join(root, stopFile), () => new Error('held'))
        : undefined

      try {
        const doctor = run(cwd, 'doctor', ...flags)
        const dry = run(cwd, 'sync', '--dry-run', ...flags)
        const sync = run(cwd, 'sync', ...flags)
        const targetIsFirst = receipts && scope === 'user'
        const message = syncFailure(sync)

        expect([doctor.code, dry.code, sync.code]).toEqual([1, 1, 1])
        expect(failedRows(doctor.stdout)).toHaveLength(1)

        expect(doctor.stdout).toMatch(
          diagnosticRow(
            'fail',
            label(targetIsFirst ? blocked : stopFile),
            message,
          ),
        )

        const missing = doctor.stdout
          .split('\n')
          .find((line) => diagnosticRow('warn', label(copy)).test(line))

        expect(missing).toContain('After you fix')

        expect(missing).toContain(
          `${syncCommand(scope, root)} reinstalls it there.`,
        )

        expect(existsSync(join(root, copy))).toBe(false)

        if (lock || targetIsFirst) {
          expect(syncFailure(dry)).toContain('An unmanaged skill exists at')
        } else {
          expect(syncFailure(dry)).toBe(message)
        }

        if (!targetIsFirst)
          expect(doctor.stdout).toMatch(
            diagnosticRow(
              'warn',
              label(blocked),
              `atlas sync stops at ${label(stopFile)} first. After you fix it, atlas sync stops here.`,
            ),
          )
      } finally {
        held?.release()

        if (original !== undefined) writeFileSync(stopPath, original)
      }

      const next = run(cwd, 'doctor', ...flags)
      expect(failedRows(next.stdout)).toHaveLength(1)

      expect(next.stdout).toMatch(
        diagnosticRow(
          'fail',
          label(blocked),
          syncFailure(run(cwd, 'sync', ...flags)),
        ),
      )
    })
  }

  test(`doctor fails only sync's first unmanaged target in ${scope} scope`, () => {
    const { cwd, root, flags, label } = targetFixture(scope)

    for (const name of ['first-skill', 'second-skill']) {
      namedSkill(cwd, name)
      const first = name === 'first-skill'

      success(
        cwd,
        'skill',
        'add',
        `./${name}`,
        '--host',
        first ? 'codex' : 'claude',
        ...flags,
      )

      const path = join(root, '.agents/skills', name)

      if (first) renameSync(path, join(root, `${name}-aside`))

      mkdirSync(path)
    }

    const config = manifestPath(root)
    const manifest = JSON.parse(readFileSync(config, 'utf8'))
    manifest.skills['second-skill'].hosts = ['codex']
    writeFileSync(config, JSON.stringify(manifest))

    const doctor = run(cwd, 'doctor', ...flags)
    const dry = run(cwd, 'sync', '--dry-run', ...flags)
    const sync = run(cwd, 'sync', ...flags)
    const first = '.agents/skills/first-skill'
    const second = '.agents/skills/second-skill'
    const message = syncFailure(sync)

    expect([doctor.code, dry.code, sync.code]).toEqual([1, 1, 1])
    expect(message).toContain(shownPath(join(root, first)))
    expect(syncFailure(dry)).toBe(message)
    expect(failedRows(doctor.stdout)).toHaveLength(1)

    expect(doctor.stdout).toMatch(
      diagnosticRow('fail', label(`${first}/SKILL.md`), message),
    )

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        label(`${second}/SKILL.md`),
        `atlas sync stops at ${label(`${first}/SKILL.md`)} first. After you fix it, atlas sync stops here.`,
      ),
    )

    renameSync(join(root, first), join(root, 'first-obstruction'))
    const next = run(cwd, 'sync', ...flags)
    expect(next.code).toBe(1)
    expect(syncFailure(next)).toContain(shownPath(join(root, second)))

    const nextDoctor = run(cwd, 'doctor', ...flags)
    expect(failedRows(nextDoctor.stdout)).toHaveLength(1)

    expect(nextDoctor.stdout).toMatch(
      diagnosticRow('fail', label(`${second}/SKILL.md`), syncFailure(next)),
    )
  })
}
