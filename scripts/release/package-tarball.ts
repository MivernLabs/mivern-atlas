type PackageManifest = {
  name?: unknown
  version?: unknown
  atlasBinarySha256?: string
}

export function packageManifest(tarball: string): PackageManifest {
  return JSON.parse(tarEntry(tarball, 'package.json'))
}

export function tarEntry(tarball: string, file: string): string {
  const result = Bun.spawnSync(['tar', '-xOf', tarball, `package/${file}`], {
    stderr: 'inherit',
  })

  if (!result.success)
    throw new Error(`Could not read ${file} from ${tarball}.`)

  return result.stdout.toString()
}

export async function binarySha256(
  tarball: string,
  binary: string,
): Promise<string> {
  const archive = Bun.spawn(['tar', '-xOf', tarball, `package/${binary}`], {
    stdout: 'pipe',
    stderr: 'inherit',
  })

  const hash = new Bun.CryptoHasher('sha256')

  for await (const chunk of archive.stdout) hash.update(chunk)

  if ((await archive.exited) !== 0)
    throw new Error(`Could not read ${binary} from ${tarball}.`)

  return hash.digest('hex')
}

export async function matchesPlatformBinary(
  tarball: string,
  binary: string,
  draftHash: string,
): Promise<boolean> {
  const actual = packageManifest(tarball)
  const registryHash = await binarySha256(tarball, binary)

  return registryHash === actual.atlasBinarySha256 && registryHash === draftHash
}
