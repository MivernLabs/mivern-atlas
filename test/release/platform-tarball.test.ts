import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import {
  binarySha256,
  matchesPlatformBinary,
} from '../../scripts/release/package-tarball'
import { homesSupport } from '../support/index.ts'

const { directory, removeFixtures } = homesSupport
const binary = 'atlas-linux-x64'
const contents = Uint8Array.of(0, 128, 255)
const hash = new Bun.CryptoHasher('sha256').update(contents).digest('hex')

afterEach(removeFixtures)

function pack(bytes: Uint8Array): string {
  const root = directory('atlas-tarball-')
  const payload = join(root, 'package')
  const tarball = join(root, 'atlas.tgz')

  mkdirSync(payload)
  writeFileSync(join(payload, binary), bytes)

  writeFileSync(
    join(payload, 'package.json'),
    JSON.stringify({ atlasBinarySha256: hash }),
  )

  const result = Bun.spawnSync(['tar', '-czf', tarball, '-C', root, 'package'])
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)

  return tarball
}

test('registry package verification hashes the actual binary bytes', async () => {
  const draft = pack(contents)
  const registry = pack(Uint8Array.of(0, 129, 255))
  const draftHash = await binarySha256(draft, binary)

  expect(draftHash).toBe(hash)
  expect(await matchesPlatformBinary(draft, binary, draftHash)).toBe(true)
  expect(await matchesPlatformBinary(registry, binary, draftHash)).toBe(false)
})
