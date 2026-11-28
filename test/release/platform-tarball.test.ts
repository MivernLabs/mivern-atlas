import { createHash } from 'node:crypto'
import { copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, expect, test } from 'bun:test'
import { matchesPackageTarball } from '../../scripts/release/package-tarball'
import { homesSupport } from '../support/index.ts'

const { directory, removeFixtures } = homesSupport
const binary = 'package/atlas-linux-x64'
const contents = Buffer.from([0, 128, 255])

const manifest = {
  name: '@mivernlabs/atlas-linux-x64',
  os: ['linux'],
  cpu: ['x64'],
}

afterEach(removeFixtures)

function tarMember(name: string, bytes: Buffer, mode: number): Buffer {
  // Write POSIX tar headers so duplicate names and modes work on every test host.
  const header = Buffer.alloc(512)
  const padding = Buffer.alloc((512 - (bytes.length % 512)) % 512)

  header.write(name)
  header.write(mode.toString(8).padStart(7, '0'), 100)
  header.write(bytes.length.toString(8).padStart(11, '0'), 124)
  header.fill(0x20, 148, 156)
  header.write('0', 156)
  header.write('ustar\0' + '00', 257)

  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148)

  return Buffer.concat([header, bytes, padding])
}

function pack(members: Buffer[], metadata = manifest): string {
  const tarball = join(directory('atlas-tarball-'), 'atlas.tgz')
  const json = Buffer.from(JSON.stringify(metadata))

  const archive = Buffer.concat([
    tarMember('package/package.json', json, 0o644),
    ...members,
    Buffer.alloc(1024),
  ])

  writeFileSync(tarball, gzipSync(archive))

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
