import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { generatePackages } from '../../scripts/release/packages.ts'
import {
  binaryName,
  targetName,
  targets,
} from '../../scripts/release/targets.ts'
import { cliSupport } from '../support/index.ts'

const { fixture, removeFixtures } = cliSupport
const notices = 'THIRD-PARTY-NOTICES.txt'
const text = readFileSync(new URL(`../../${notices}`, import.meta.url), 'utf8')

afterEach(removeFixtures)

test('copies the generated license notices into both npm package kinds', () => {
  const directory = fixture()
  const target = targets[0]!
  const binary = binaryName(target)
  const output = join(directory, 'npm')

  writeFileSync(join(directory, binary), 'fixture')
  generatePackages(directory, [target], output)

  for (const name of ['atlas', `atlas-${targetName(target)}`]) {
    expect(readFileSync(join(output, name, notices), 'utf8')).toBe(text)

    expect(
      JSON.parse(readFileSync(join(output, name, 'package.json'), 'utf8'))
        .files,
    ).toContain(notices)
  }
})

test.skipIf(process.platform === 'win32')(
  'archives the binary with the project license and dependency notices',
  () => {
    const directory = fixture()
    const file = 'atlas-fixture'
    const archive = join(directory, `${file}.tar.gz`)

    for (const [name, contents] of [
      [file, 'binary'],
      ['LICENSE', 'Atlas license'],
      [notices, text],
      ['SHA256SUMS', `digest  ${file}\n`],
    ] as const) {
      writeFileSync(join(directory, name), contents)
    }

    const script = new URL(
      '../../scripts/release/archive-binaries.sh',
      import.meta.url,
    ).pathname

    expect(
      Bun.spawnSync(['bash', script, directory], { env: childEnvironment({}) })
        .exitCode,
    ).toBe(0)

    expect(existsSync(archive)).toBe(true)

    const unpacked = Bun.spawnSync(['tar', '-xOf', archive, notices], {
      env: childEnvironment({}),
    })

    expect(unpacked.exitCode).toBe(0)
    expect(unpacked.stdout.toString()).toBe(text)
  },
)
