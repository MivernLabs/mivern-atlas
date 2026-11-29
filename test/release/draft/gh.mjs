import { createHash } from 'node:crypto'
import { execPath, argv, env, exit, stdout } from 'node:process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = argv.slice(2)
const file = 'assets.json'
const assets = JSON.parse(readFileSync(file, 'utf8'))
const endpoint = args.find((arg) => arg.startsWith('repos/'))
const id = Number(endpoint?.split('/').at(-1))
const releaseFile = 'releases.json'
const releases = JSON.parse(readFileSync(releaseFile, 'utf8'))
const upload = args.find((arg) => arg.startsWith('https://uploads.github.com/'))
const emit = (value) => stdout.write(JSON.stringify(value) + '\n')
const save = (metadata) => writeFileSync(file, JSON.stringify(metadata))

function assetFile(asset) {
  return join('remote', asset.name)
}

if (endpoint?.includes('/actions/runs/')) {
  // artifacts.json lists this run's artifacts. A file with fail set makes the lookup fail.
  const listed = existsSync('artifacts.json')
    ? JSON.parse(readFileSync('artifacts.json', 'utf8'))
    : { artifacts: [] }

  if (listed.fail) exit(1)

  emit(listed)
} else if (
  args.includes('PATCH') &&
  endpoint === 'repos/example/atlas/releases/1'
) {
  writeFileSync(
    releaseFile,
    JSON.stringify({
      ...releases,
      pages: releases.pages.map((page) =>
        page.map((release) =>
          release.id === 1 ? { ...release, draft: false } : release,
        ),
      ),
    }),
  )
} else if (endpoint?.includes('/git/ref/tags/')) {
  emit({ type: 'commit', sha: env.GITHUB_SHA })
} else if (endpoint?.endsWith('/releases?per_page=100')) {
  if (releases.lag > 0) {
    writeFileSync(
      releaseFile,
      JSON.stringify({ ...releases, lag: releases.lag - 1 }),
    )

    emit([[]])
  } else {
    emit(releases.pages)
  }
} else if (args[0] === 'release' && args[1] === 'create') {
  const release = {
    id: 1,
    draft: true,
    tag_name: args[2],
    upload_url:
      'https://uploads.github.com/repos/example/atlas/releases/1/assets{?name,label}',
  }

  writeFileSync(releaseFile, JSON.stringify({ pages: [[release]], lag: 1 }))
} else if (endpoint === 'repos/example/atlas/releases/1/assets?per_page=100') {
  emit([assets])
} else if (args.includes('DELETE')) {
  if (!assets.some((asset) => asset.id === id)) exit(2)

  save(assets.filter((asset) => asset.id !== id))
} else if (args.includes('Accept: application/octet-stream')) {
  const asset = assets.find((entry) => entry.id === id)

  if (asset?.state !== 'uploaded') exit(2)

  stdout.write(readFileSync(assetFile(asset)))
} else if (upload && args.includes('POST')) {
  const { pathname, searchParams } = new URL(upload)
  const source = args[args.indexOf('--input') + 1]
  const name = searchParams.get('name')

  if (pathname !== '/repos/example/atlas/releases/1/assets') exit(2)
  if (assets.some((asset) => asset.name === name)) exit(2)

  const contents = readFileSync(source)
  const digest = 'sha256:' + createHash('sha256').update(contents).digest('hex')
  copyFileSync(source, assetFile({ name }))

  save([
    ...assets,
    { name, id: Date.now(), state: 'uploaded', size: contents.length, digest },
  ])
} else {
  throw new Error(`Unexpected gh arguments: ${args.join(' ')} (${execPath})`)
}
