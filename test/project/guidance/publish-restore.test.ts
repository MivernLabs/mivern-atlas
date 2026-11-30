import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect } from 'bun:test'
import {
  createProject,
  removeScope,
  syncProject,
} from '../../../src/project/index.ts'
import {
  guidanceSupport,
  homesSupport,
  scopesSupport,
  withoutWriteAccess,
} from '../../support/index.ts'

const { homeFixture, emptyProfile, runner } = guidanceSupport
const { homeTest, test } = homesSupport
const root = process.getuid?.() === 0

afterEach(scopesSupport.removeFixtures)

const injected = () => new Error('Injected failure.')

test('a scope removal that Atlas put back keeps its records, so a rerun deletes the files', async () => {
  const cwd = scopesSupport.fixture()
  mkdirSync(join(cwd, 'frontend'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    '{"schema":1,"packs":{},"scopes":{"frontend":{"packs":{}}}}\n',
  )

  scopesSupport.success(cwd, 'sync')
  const records = readFileSync(join(cwd, '.atlas/scope-installs.json'))
  const bridge = join(cwd, 'frontend/CLAUDE.md')

  const project = createProject(cwd, 'project', undefined, (path) => {
    if (path === bridge) throw injected()
  })

  await expect(removeScope(project, 'frontend')).rejects.toThrow(
    'Injected failure.',
  )

  expect(readFileSync(join(cwd, '.atlas/scope-installs.json'))).toEqual(records)

  expect(existsSync(join(cwd, 'frontend/AGENTS.md'))).toBe(true)

  expect(scopesSupport.success(cwd, 'scope', 'remove', 'frontend')).toContain(
    'Deleted frontend/AGENTS.md.',
  )

  expect(existsSync(join(cwd, 'frontend/AGENTS.md'))).toBe(false)
  expect(existsSync(bridge)).toBe(false)
})

homeTest(
  'a refusal at the first guide says that Atlas put nothing back',
  async () => {
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    for (const folder of ['.claude', '.codex']) mkdirSync(join(home, folder))

    const project = createProject(home, 'user', home, () => {
      throw Object.assign(new Error('EPERM: operation not permitted'), {
        code: 'EPERM',
      })
    })

    const failure = syncProject(project)

    await expect(failure).rejects.toThrow(
      'Atlas cannot change ~/.codex/AGENTS.md. The system refused the change with EPERM. Close any program that holds ~/.codex/AGENTS.md and check',
    )

    await expect(failure).rejects.not.toThrow('put back')
    expect(existsSync(join(home, '.codex/AGENTS.md'))).toBe(false)
  },
)

homeTest(
  'a rollback keeps a guide edited in place and names its earlier content',
  async () => {
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    for (const folder of ['.claude', '.codex']) mkdirSync(join(home, folder))
    const first = join(home, '.codex/AGENTS.md')
    writeFileSync(first, '# My Codex guide\n')

    const project = createProject(home, 'user', home, (path) => {
      if (path !== join(home, '.claude/CLAUDE.md')) return

      appendFileSync(first, 'Saved in place.\n')

      throw injected()
    })

    await expect(syncProject(project)).rejects.toThrow(
      /Injected failure\. Atlas could not put back every file\. .*AGENTS\.md changed after Atlas wrote it\. Its earlier content is in .*\.atlas-write-[^/\\]+[/\\]original\./,
    )

    expect(readFileSync(first, 'utf8')).toEndWith('Saved in place.\n')

    const [staging] = readdirSync(join(home, '.codex')).filter((entry) =>
      entry.startsWith('.atlas-write-'),
    )

    expect(
      readFileSync(join(home, '.codex', staging!, 'original'), 'utf8'),
    ).toBe('# My Codex guide\n')
  },
)

test.skipIf(root)(
  'a project folder that refuses writes is named as the project folder',
  () => {
    const cwd = scopesSupport.fixture()
    const run = runner(cwd)
    expect(run('init').code).toBe(0)
    const agents = readFileSync(join(cwd, 'AGENTS.md'))

    const added = withoutWriteAccess(cwd, () => run('add', 'react'))

    expect(added.code).toBe(1)
    expect(added.stderr).toContain('Atlas cannot write to the project folder.')
    expect(readFileSync(join(cwd, 'AGENTS.md'))).toEqual(agents)
  },
)
