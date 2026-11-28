import { createHash } from 'node:crypto'
import { execPath, argv, env, exit, stdout } from 'node:process'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const args = argv.slice(2)
const file = 'assets.json'
const assets = JSON.parse(readFileSync(file, 'utf8'))
const endpoint = args.find((arg) => arg.startsWith('repos/'))
const id = Number(endpoint?.split('/').at(-1))
const emit = (value) => stdout.write(JSON.stringify(value) + '\n')
const save = (metadata) => writeFileSync(file, JSON.stringify(metadata))

function assetFile(asset) {
  return join('remote', asset.name)
}

if (endpoint?.includes('/git/ref/tags/')) {
  emit({ type: 'commit', sha: env.GITHUB_SHA })
} else if (endpoint?.endsWith('/releases?per_page=100')) {
  emit({ id: 1, draft: true })
} else if (endpoint?.endsWith('/assets?per_page=100')) {
  emit([assets])
} else if (args.includes('DELETE')) {
  if (!assets.some((asset) => asset.id === id)) exit(2)

  save(assets.filter((asset) => asset.id !== id))
} else if (args.includes('Accept: application/octet-stream')) {
  const asset = assets.find((entry) => entry.id === id)
  stdout.write(readFileSync(assetFile(asset)))
} else if (args[1] === 'upload') {
  const source = args[3]
  const name = basename(source)

  if (assets.some((asset) => asset.name === name)) exit(2)

  const contents = readFileSync(source)
  const digest = 'sha256:' + createHash('sha256').update(contents).digest('hex')
  copyFileSync(source, assetFile({ name }))

  save([
    ...assets,
    { name, id: Date.now(), state: 'uploaded', size: contents.length, digest },
  ])
} else if (args[1] === 'download') {
  const directory = args[args.indexOf('--dir') + 1]

  for (const [index, option] of args.entries()) {
    if (option !== '--pattern') continue

    const name = args[index + 1]
    const asset = assets.find((entry) => entry.name === name)

    if (asset?.state !== 'uploaded') exit(2)

    copyFileSync(assetFile(asset), join(directory, name))
  }
} else {
  throw new Error(`Unexpected gh arguments: ${args.join(' ')} (${execPath})`)
}
