import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { version } from '../../package.json'
import { releaseNotes } from './changelog'
import { binaryName, targetName, targets } from './targets'

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
  throw new Error('Release versions must be plain X.Y.Z.')

const tag = `v${version}`

if (process.env.GITHUB_EVENT_NAME === 'push') {
  if (process.env.GITHUB_REF !== `refs/tags/${tag}`)
    throw new Error(
      `Expected tag ${tag} from package.json. Got ${process.env.GITHUB_REF}.`,
    )

  const ancestry = Bun.spawnSync(
    ['git', 'merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main'],
    { stderr: 'inherit' },
  )

  if (!ancestry.success)
    throw new Error(
      `The commit tagged ${tag} must be an ancestor of origin/main.`,
    )
}

const notes = releaseNotes(readFileSync('CHANGELOG.md', 'utf8'), version)

if (!notes)
  throw new Error(
    `Add a ## [${version}] section with release notes to CHANGELOG.md.`,
  )

mkdirSync('dist', { recursive: true })
writeFileSync('dist/release-notes.md', notes + '\n')

const matrix = {
  include: targets.map((target) => ({
    name: targetName(target),
    runner: target.runner,
    binary: binaryName(target),
    musl: 'libc' in target && target.libc === 'musl',
  })),
}

const macos = {
  include: matrix.include.filter(({ name }) => name.startsWith('darwin-')),
}

const output = process.env.GITHUB_OUTPUT

if (output)
  appendFileSync(
    output,
    `matrix=${JSON.stringify(matrix)}\nmacos=${JSON.stringify(macos)}\nversion=${version}\n`,
  )
