import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { version } from '../../package.json'
import { binaryName, targetName, targets } from './targets'

const tag = `v${version}`

if (
  process.env.GITHUB_EVENT_NAME === 'push' &&
  process.env.GITHUB_REF !== `refs/tags/${tag}`
) {
  throw new Error(
    `Expected tag ${tag} from package.json. Got ${process.env.GITHUB_REF}.`,
  )
}

const changelog = readFileSync('CHANGELOG.md', 'utf8')
const sections = changelog.split(/^## /m)

const section = sections.find(
  (entry) => entry.split(/\r?\n/, 1)[0] === `[${version}]`,
)

const notes = section?.split(/\r?\n/).slice(1).join('\n').trim()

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

const output = process.env.GITHUB_OUTPUT

if (output)
  appendFileSync(
    output,
    `matrix=${JSON.stringify(matrix)}\nversion=${version}\n`,
  )
