import { createHash } from 'node:crypto'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { matchesPackageTarball } from '../../scripts/release/package-tarball'
import { homesSupport } from '../support/index.ts'
import { tarMember, writePackageTarball } from './tarball-fixture.ts'

const { directory, removeFixtures } = homesSupport
const binary = 'package/atlas-linux-x64'
const contents = Buffer.from([0, 128, 255])

const manifest = {
  name: '@mivernlabs/atlas-linux-x64',
  os: ['linux'],
  cpu: ['x64'],
}

afterEach(removeFixtures)

function pack(members: Buffer[], metadata = manifest): string {
  const tarball = join(directory('atlas-tarball-'), 'atlas.tgz')
  writePackageTarball(tarball, metadata, members)

  return tarball
}

const executable = tarMember(binary, contents, 0o755)

test('accepts a byte-identical registry tarball and checks advertised integrity', async () => {
  const draft = pack([executable])
  const registry = join(directory('atlas-registry-'), 'atlas.tgz')
  copyFileSync(draft, registry)

  const digest = createHash('sha512')
    .update(await Bun.file(draft).bytes())
    .digest('base64')

  expect(await matchesPackageTarball(draft, registry)).toBe(true)

  expect(await matchesPackageTarball(draft, registry, `sha512-${digest}`)).toBe(
    true,
  )

  expect(await matchesPackageTarball(draft, registry, 'sha512-wrong')).toBe(
    false,
  )
})

test.each([
  [
    'changed binary bytes',
    [tarMember(binary, Buffer.from([0, 129, 255]), 0o755)],
  ],
  [
    'a hidden entry',
    [
      executable,
      tarMember('other/atlas-linux-x64', Buffer.from('different'), 0o755),
    ],
  ],
  [
    'a binary split across two members',
    [
      tarMember(binary, contents.subarray(0, 1), 0o755),
      tarMember(binary, contents.subarray(1), 0o755),
    ],
  ],
  ['a binary with mode 0644', [tarMember(binary, contents, 0o644)]],
] as const)(
  'rejects a registry tarball with %s',
  async (_description, members) => {
    const draft = pack([executable])
    const registry = pack([...members])

    expect(await matchesPackageTarball(draft, registry)).toBe(false)
  },
)

test('rejects a registry tarball with a changed package.json', async () => {
  const draft = pack([executable])

  const metadata = {
    ...manifest,
    os: ['darwin'],
    scripts: { postinstall: 'echo changed' },
  }

  const registry = pack([executable], metadata)

  expect(await matchesPackageTarball(draft, registry)).toBe(false)
})
