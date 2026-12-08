import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, expect, test } from 'bun:test'
import {
  gooseSources,
  sourceWarnings,
  splitPaths,
} from '../../src/mcp-management/goose-sources.ts'
import { type DriverContext } from '../../src/mcp-management/driver.ts'

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-goose-')))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const team = 'extensions:\n  tools:\n    timeout: 60\n  on:\n    timeout: 60\n'

function messages(
  warnings: ReturnType<ReturnType<typeof sourceWarnings>>,
): string[] {
  return warnings.map(({ file, message }) => message(file))
}

test('warns for a system-style source the way it warns for any other', () => {
  const system = join(folder, 'etc', 'goose', 'config.yaml')
  mkdirSync(join(folder, 'etc', 'goose'), { recursive: true })
  writeFileSync(system, team)

  const warnings = sourceWarnings({
    sources: [{ file: system }, { file: join(folder, 'missing.yaml') }],
    userFile: join(folder, 'config.yaml'),
    replaced: false,
  })

  expect(messages(warnings('tools'))).toEqual([
    `Goose merges extensions.tools from ${system} into the entry Atlas manages.`,
  ])

  expect(messages(warnings('on'))).toHaveLength(1)
  expect(warnings('other')).toEqual([])
})

test.skipIf(process.platform === 'win32')(
  'follows a linked source and names the path Goose reads',
  () => {
    const real = join(folder, 'real.yaml')
    const link = join(folder, 'linked.yaml')
    writeFileSync(real, team)
    symlinkSync(real, link)

    const warnings = sourceWarnings({
      sources: [{ file: link }],
      userFile: join(folder, 'config.yaml'),
      replaced: true,
    })

    expect(messages(warnings('tools'))).toEqual([
      `Goose merges extensions.tools from ${link} into the entry Atlas manages.`,
      `Goose reads extensions from the EXTENSIONS environment variable instead of ${join(folder, 'config.yaml')}.`,
    ])
  },
)

test('skips a source Goose could not parse', () => {
  const broken = join(folder, 'broken.yaml')
  writeFileSync(broken, 'extensions: [\n')

  const warnings = sourceWarnings({
    sources: [{ file: broken }],
    userFile: join(folder, 'config.yaml'),
    replaced: false,
  })

  expect(warnings('tools')).toEqual([])
})

test('keeps additional sources as given and ignores them under --home', () => {
  const context = { homeOverride: undefined } as DriverContext
  const saved = process.env.GOOSE_ADDITIONAL_CONFIG_FILES
  const given = ['link/../team.yaml', '', join(folder, 'abs.yaml')]
  process.env.GOOSE_ADDITIONAL_CONFIG_FILES = given.join(delimiter)

  try {
    expect(gooseSources(context).slice(1)).toEqual([
      { file: 'link/../team.yaml', asGiven: true },
      { file: join(folder, 'abs.yaml'), asGiven: true },
    ])

    expect(gooseSources({ ...context, homeOverride: folder })).toEqual([])
  } finally {
    if (saved === undefined) delete process.env.GOOSE_ADDITIONAL_CONFIG_FILES
    else process.env.GOOSE_ADDITIONAL_CONFIG_FILES = saved
  }
})

test('splits paths the way Rust split_paths does on each platform', () => {
  expect(splitPaths('a:b::"c;d"', 'linux')).toEqual(['a', 'b', '"c;d"'])
  expect(splitPaths('/x/a.yaml', 'darwin')).toEqual(['/x/a.yaml'])

  expect(
    splitPaths('C:\\a.yaml;"C:\\b;c.yaml";;"D:\\d".yaml', 'win32'),
  ).toEqual(['C:\\a.yaml', 'C:\\b;c.yaml', 'D:\\d.yaml'])

  expect(splitPaths('', 'win32')).toEqual([])
})

// The OS follows `link` before `..`. A lexical resolve would read team.yaml
// in the working folder instead.
test.skipIf(process.platform === 'win32')(
  'reads a source through a link before ..',
  () => {
    const work = join(folder, 'work')
    mkdirSync(join(folder, 'group', 'sub'), { recursive: true })
    mkdirSync(work)
    writeFileSync(join(folder, 'group', 'team.yaml'), team)
    writeFileSync(join(work, 'team.yaml'), 'extensions: {}\n')
    symlinkSync(join(folder, 'group', 'sub'), join(work, 'link'))
    const cwd = process.cwd()
    process.chdir(work)

    try {
      const warnings = sourceWarnings({
        sources: [{ file: 'link/../team.yaml', asGiven: true }],
        userFile: join(folder, 'config.yaml'),
        replaced: false,
      })

      expect(warnings('tools')).toEqual([
        expect.objectContaining({ file: 'link/../team.yaml', asGiven: true }),
      ])

      expect(messages(warnings('tools'))).toEqual([
        'Goose merges extensions.tools from link/../team.yaml into the entry Atlas manages.',
      ])
    } finally {
      process.chdir(cwd)
    }
  },
)
