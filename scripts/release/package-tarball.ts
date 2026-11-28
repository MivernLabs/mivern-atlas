type PackageManifest = {
  name?: unknown
  version?: unknown
}

export function packageManifest(tarball: string): PackageManifest {
  const result = Bun.spawnSync(
    ['tar', '-xOf', tarball, 'package/package.json'],
    { stderr: 'inherit' },
  )

  if (!result.success)
    throw new Error(`Could not read package.json from ${tarball}.`)

  return JSON.parse(result.stdout.toString())
}

async function tarballIntegrity(tarball: string): Promise<string> {
  const hash = new Bun.CryptoHasher('sha512')

  for await (const chunk of Bun.file(tarball).stream()) hash.update(chunk)

  return `sha512-${hash.digest('base64')}`
}

export async function matchesPackageTarball(
  draft: string,
  published: string,
  advertisedIntegrity?: unknown,
): Promise<boolean> {
  const expected = await tarballIntegrity(draft)
  const actual = await tarballIntegrity(published)

  return (
    actual === expected &&
    (advertisedIntegrity === undefined || advertisedIntegrity === actual)
  )
}
