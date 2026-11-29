import { createHash } from 'node:crypto'

type Published = { readonly name: string; readonly access: unknown }

type PublishBody = {
  name: string
  access?: unknown
  versions: Record<string, Record<string, unknown>>
  _attachments: Record<string, { data: string }>
}

// Serves the parts of the npm registry API that publish.ts uses: packuments,
// tarballs and publish requests.
export function fakeRegistry(
  // Runs after the registry stores each published package.
  onPublish: (name: string) => void = () => {},
) {
  const packuments = new Map<string, Record<string, Record<string, unknown>>>()
  const tarballs = new Map<string, Uint8Array<ArrayBuffer>>()
  const published: Published[] = []
  const requests: string[] = []

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname)
      requests.push(`${request.method} ${path}`)
      const tarball = tarballs.get(path)

      if (request.method === 'GET' && tarball) return new Response(tarball)

      const name = path.slice(1)
      const versions = packuments.get(name)

      if (request.method === 'PUT') {
        const body = (await request.json()) as PublishBody

        for (const [file, { data }] of Object.entries(body._attachments)) {
          const [version, manifest] = Object.entries(body.versions)[0] ?? []

          if (!version || !manifest) return new Response('{}', { status: 400 })

          add(body.name, version, manifest, Buffer.from(data, 'base64'), file)
        }

        published.push({ name: body.name, access: body.access })
        onPublish(body.name)

        return Response.json({ ok: true })
      }

      if (!versions)
        return Response.json({ error: 'Not found' }, { status: 404 })

      const latest = Object.keys(versions).at(-1)

      return Response.json({ name, 'dist-tags': { latest }, versions })
    },
  })

  const url = `http://127.0.0.1:${server.port}/`

  function add(
    name: string,
    version: string,
    manifest: Record<string, unknown>,
    bytes: Uint8Array,
    file = `${name.replace('@', '').replace('/', '-')}-${version}.tgz`,
  ): void {
    const path = `/${name}/-/${file}`
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
    const shasum = createHash('sha1').update(bytes).digest('hex')

    tarballs.set(path, new Uint8Array(bytes))

    packuments.set(name, {
      ...packuments.get(name),
      [version]: {
        ...manifest,
        name,
        version,
        dist: { tarball: new URL(path, url).href, integrity, shasum },
      },
    })
  }

  // The bytes the registry stored for a published version.
  function tarballOf(name: string, version: string): Uint8Array | undefined {
    const dist = packuments.get(name)?.[version]?.dist as
      { tarball: string } | undefined

    return (
      dist && tarballs.get(decodeURIComponent(new URL(dist.tarball).pathname))
    )
  }

  return {
    url,
    published,
    requests,
    add,
    tarballOf,
    stop: () => server.stop(true),
  }
}
