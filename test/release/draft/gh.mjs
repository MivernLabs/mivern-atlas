import { createHash } from 'node:crypto'
import { execPath, argv, env, exit, stdout } from 'node:process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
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
const listings = 'asset-listings'

const replaced = existsSync('replaced.json')
  ? JSON.parse(readFileSync('replaced.json', 'utf8'))
  : undefined

function assetFile(asset) {
  return join('remote', asset.name)
}

if (/\/actions\/runs\/\d+$/.test(endpoint ?? '')) {
  // Run 42 is the only run. run.json overrides its metadata.
  if (!endpoint.endsWith('/actions/runs/42')) exit(1)

  emit({
    path: '.github/workflows/release.yml',
    event: 'push',
    head_branch: env.TAG,
    head_sha: env.GITHUB_SHA,
    ...(existsSync('run.json')
      ? JSON.parse(readFileSync('run.json', 'utf8'))
      : {}),
  })
} else if (args[0] === 'run' && args[1] === 'download') {
  // artifact/<name>/ holds the files of each artifact of run 42.
  const name = args[args.indexOf('--name') + 1]
  const source = join('artifact', name)

  if (args[2] !== '42' || !existsSync(source)) exit(1)

  cpSync(source, args[args.indexOf('--dir') + 1], { recursive: true })
} else if (endpoint?.includes('/actions/runs/')) {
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
  // Like GitHub, the request renames the release when it sends tag_name.
  // reportTag makes the response name another tag.
  const field = args.find((arg) => arg.startsWith('tag_name='))
  const tag = field?.slice('tag_name='.length)

  const pages = releases.pages.map((page) =>
    page.map((release) =>
      release.id === 1
        ? {
            ...release,
            tag_name: tag ?? release.tag_name,
            draft: false,
            immutable: releases.immutable === true,
          }
        : release,
    ),
  )

  writeFileSync(releaseFile, JSON.stringify({ ...releases, pages }))

  const published = pages.flat().find((release) => release.id === 1)
  emit({ ...published, tag_name: releases.reportTag ?? published.tag_name })
} else if (endpoint === 'repos/example/atlas/releases/1') {
  emit(releases.pages.flat().find((release) => release.id === 1))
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

    // renameAfterLookup simulates an editor who renames the draft right after
    // the script found it.
    if (releases.renameAfterLookup)
      writeFileSync(
        releaseFile,
        JSON.stringify({
          ...releases,
          renameAfterLookup: undefined,
          pages: releases.pages.map((page) =>
            page.map((release) => ({
              ...release,
              tag_name: releases.renameAfterLookup,
            })),
          ),
        }),
      )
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
  // replaced.json simulates an editor: from listing number "from" on, GitHub
  // reports its assets instead, and serves their bytes from replaced/.
  const count = existsSync(listings)
    ? Number(readFileSync(listings, 'utf8')) + 1
    : 1

  writeFileSync(listings, String(count))

  emit([count >= (replaced?.from ?? Infinity) ? replaced.assets : assets])
} else if (args.includes('DELETE')) {
  if (!assets.some((asset) => asset.id === id)) exit(2)

  save(assets.filter((asset) => asset.id !== id))
} else if (args.includes('Accept: application/octet-stream')) {
  const asset = assets.find((entry) => entry.id === id)
  const swapped = replaced?.assets.find((entry) => entry.id === id)

  if (asset === undefined && swapped?.state === 'uploaded')
    stdout.write(readFileSync(join('replaced', swapped.name)))
  else if (asset?.state !== 'uploaded') exit(2)
  else stdout.write(readFileSync(assetFile(asset)))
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
