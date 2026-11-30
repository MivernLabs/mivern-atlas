import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha256File } from '../checksum'

// RELEASE_ASSET_SHA256SUMS lists every draft asset in sha256sum format.
const entry = /^([0-9a-f]{64}) [ *](.+)$/

// Every tarball must match the draft release before the script writes to any
// registry, so a changed or substituted tarball never reaches npm.
export async function verifyDraftTarballs(
  directory: string,
  files: readonly string[],
  manifest: string,
): Promise<void> {
  const expected = readManifest(manifest)

  for (const file of files) {
    const hash = expected.get(file)

    if (hash === undefined)
      throw new Error(
        `${manifest} lists no ${file}. No packages were published.`,
      )

    if ((await sha256File(join(directory, file))) !== hash)
      throw new Error(
        `${file} does not match ${manifest}. No packages were published.`,
      )
  }
}

function readManifest(path: string): ReadonlyMap<string, string> {
  let text: string

  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(
      `Could not read ${path}. Take RELEASE_ASSET_SHA256SUMS from the draft-manifest artifact of the release run with scripts/release/fetch-draft-manifest.sh first.`,
      { cause: error },
    )
  }

  const hashes = new Map<string, string>()

  for (const line of text.split('\n')) {
    const match = entry.exec(line)

    if (match?.[1] && match[2]) hashes.set(match[2], match[1])
  }

  return hashes
}
