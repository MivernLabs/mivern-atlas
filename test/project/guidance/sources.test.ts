import { join, relative, sep } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { guidanceSupport, homesSupport } from '../../support/index.ts'

const { fixture, homeFixture, emptyProfile, runner } = guidanceSupport
const { homeTest } = homesSupport

homeTest(
  'user add resolves relative descriptor arguments from the working directory',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const elsewhere = fixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['claude'])
    const pack = join(cwd, 'catalog', 'review')
    mkdirSync(pack, { recursive: true })
    writeFileSync(join(pack, 'rules.md'), '# User review rules\n')

    writeFileSync(
      join(pack, '1.0.0.json'),
      JSON.stringify({
        schema: 1,
        name: 'review',
        version: '1.0.0',
        resources: [{ kind: 'instructions', path: 'rules.md' }],
      }),
    )

    expect(
      runner(cwd)('add', './catalog/review/1.0.0.json', ...scope).code,
    ).toBe(0)

    const manifest = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.json'), 'utf8'),
    )

    // A source outside the home is stored relative to the home's resolved path.
    expect(Object.values(manifest.sources)).toEqual([
      relative(realpathSync(home), join(cwd, 'catalog')).split(sep).join('/'),
    ])

    const file = join(home, '.claude/CLAUDE.md')
    rmSync(file)
    expect(runner(elsewhere)('sync', ...scope).code).toBe(0)
    expect(readFileSync(file, 'utf8')).toContain('# User review rules\n')
  },
)

homeTest(
  'user source add stores a local catalog relative to the home and renders its packs',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const elsewhere = fixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex'])
    const pack = join(cwd, 'personal', 'packs', 'habits')
    mkdirSync(pack, { recursive: true })
    writeFileSync(join(pack, '1.0.0.md'), '# Personal habits\n')

    writeFileSync(
      join(pack, '1.0.0.json'),
      JSON.stringify({
        schema: 1,
        name: 'habits',
        version: '1.0.0',
        resources: [{ kind: 'instructions', path: '1.0.0.md' }],
      }),
    )

    expect(
      runner(cwd)('source', 'add', 'personal', './personal/packs', ...scope)
        .code,
    ).toBe(0)

    const manifest = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.json'), 'utf8'),
    )

    expect(manifest.sources).toEqual({
      personal: relative(realpathSync(home), join(cwd, 'personal', 'packs'))
        .split(sep)
        .join('/'),
    })

    expect(runner(elsewhere)('add', 'personal/habits', ...scope).code).toBe(0)

    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toContain(
      '# Personal habits\n',
    )

    expect(existsSync(join(cwd, 'atlas.json'))).toBe(false)
  },
)
