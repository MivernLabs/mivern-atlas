import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { pipeline } from 'node:stream'
import { once } from 'node:events'

export async function withPlatformRegistry(platform, install) {
  const { name, version, tarball } = platform
  const size = statSync(tarball).size
  const hash = createHash('sha512')

  for await (const chunk of createReadStream(tarball)) hash.update(chunk)

  const integrity = `sha512-${hash.digest('base64')}`
  const archive = '/platform.tgz'

  const server = createServer((request, response) => {
    if (request.url === archive) {
      response.setHeader('Content-Type', 'application/octet-stream')
      response.setHeader('Content-Length', size)
      pipeline(createReadStream(tarball), response, () => {})

      return
    }

    response.setHeader('Content-Type', 'application/json')

    if (decodeURIComponent(request.url) !== '/' + name) {
      response.writeHead(404).end('{}')

      return
    }

    response.end(
      JSON.stringify({
        name,
        'dist-tags': { latest: version },
        versions: {
          [version]: {
            ...platform.manifest,
            dist: { tarball: registry + archive, integrity },
          },
        },
      }),
    )
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const registry = `http://127.0.0.1:${server.address().port}`

  try {
    await install(registry)
  } finally {
    server.close()
  }
}
