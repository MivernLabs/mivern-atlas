import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { applySignedBinaries } from '../../../scripts/release/signed-binaries'
import { homesSupport } from '../../support/index.ts'

const { directory, removeFixtures } = homesSupport
const macos = ['atlas-darwin-arm64', 'atlas-darwin-x64']

afterEach(removeFixtures)

function sha256(contents: string): string {
  return new Bun.CryptoHasher('sha256').update(contents).digest('hex')
}

// Build binaries in one folder and the signing job's artifacts in another.
function fixture() {
  const binaries = directory('atlas-binaries-')
  const signed = directory('atlas-signed-')

  for (const name of macos) {
    writeFileSync(join(binaries, name), `unsigned ${name}`)
    writeFileSync(join(signed, name), `signed ${name}`)

    writeFileSync(
      join(signed, `${name}.sha256`),
      `${sha256(`signed ${name}`)}  ${name}\n`,
    )
  }

  return { binaries, signed }
}

test('replaces each macOS build binary with its recorded signed binary', async () => {
  const { binaries, signed } = fixture()

  await applySignedBinaries(signed, binaries)

  for (const name of macos)
    expect(readFileSync(join(binaries, name), 'utf8')).toBe(`signed ${name}`)
})

test.each(macos)('refuses to pack without the signed %s', async (name) => {
  const { binaries, signed } = fixture()
  rmSync(join(signed, name))

  await expect(applySignedBinaries(signed, binaries)).rejects.toThrow(
    `The signing job left no ${name} and ${name}.sha256 in ${signed}.`,
  )

  expect(readFileSync(join(binaries, 'atlas-darwin-x64'), 'utf8')).toBe(
    'unsigned atlas-darwin-x64',
  )
})

test('refuses a signed binary without its recorded hash', async () => {
  const { binaries, signed } = fixture()
  rmSync(join(signed, 'atlas-darwin-arm64.sha256'))

  await expect(applySignedBinaries(signed, binaries)).rejects.toThrow(
    'The signing job left no atlas-darwin-arm64 and atlas-darwin-arm64.sha256',
  )
})

test('refuses a signed binary that differs from its recorded hash', async () => {
  const { binaries, signed } = fixture()
  writeFileSync(join(signed, 'atlas-darwin-x64'), 'changed')

  await expect(applySignedBinaries(signed, binaries)).rejects.toThrow(
    `${join(signed, 'atlas-darwin-x64')} does not match`,
  )
})

test('refuses a signed artifact that holds the unsigned build binary', async () => {
  const { binaries, signed } = fixture()
  const name = 'atlas-darwin-arm64'
  writeFileSync(join(signed, name), `unsigned ${name}`)

  writeFileSync(
    join(signed, `${name}.sha256`),
    `${sha256(`unsigned ${name}`)}  ${name}\n`,
  )

  await expect(applySignedBinaries(signed, binaries)).rejects.toThrow(
    `${join(signed, name)} is the unsigned build binary.`,
  )
})
