import { posix } from 'node:path'
import { bundledDescriptors } from '../../packs/catalog.generated.ts'
import { resolvePack, bundledSkills } from '../../src/catalog/index.ts'
import { record } from '../../src/json/index.ts'
import { fence, navigation, page, pageLink } from './markdown.ts'

const groups = {
  'Engineering and workflow': [
    'core',
    'agent-workflow',
    'engineering-workflows',
    'git-hygiene',
    'docs-writing',
    'portable-library',
  ],
  Languages: ['python', 'ruby-sorbet', 'rust', 'typescript'],
  'Frameworks and stacks': [
    'cloudflare-workers',
    'component-library',
    'design-system',
    'fastapi',
    'graphql-api',
    'hono-services',
    'ml-experiments',
    'rails',
    'react',
    'zod',
  ],
  'Layout and runtime alternatives': [
    'react-type-based',
    'rust-no-std',
    'typescript-classes',
  ],
}

function packPagesFor(name: string, versions: string[]) {
  const pack = resolvePack(name)
  const markdown = pack.markdown.replaceAll('\r\n', '\n').trim()
  const firstSection = /^(# .+)\n\n([^\n]+)\n\n/.exec(markdown)

  if (!firstSection)
    throw new Error(`Expected a title and a short description in pack ${name}.`)

  const title = firstSection[1]!.slice(2)
  const description = firstSection[2]!
  const rules = markdown.slice(firstSection[0].length)

  const earlier = versions
    .filter((version) => version !== pack.version)
    .sort((a, b) => Bun.semver.order(b, a))
    .map((version) => `\`${version}\``)

  const skills = bundledSkills.filter(
    (skill) => skill.pack === name && skill.version === pack.version,
  )

  const body = [
    description,
    `Latest version is \`${pack.version}\`.`,
    earlier.length
      ? `Earlier versions are ${earlier.join(', ')}.`
      : 'This is the first bundled version.',
    'Select this pack from your project root.',
    fence(`atlas add ${name}`, 'sh'),
    ...(skills.length
      ? ['Use the separate skill command below to install a bundled skill.']
      : []),
    rules,
    '## Bundled skills',
    ...(skills.length
      ? skills.map(skillSection)
      : ['This pack contains rules.']),
  ].join('\n\n')

  return { description, content: page(title, description, body) }
}

function skillSection(skill: (typeof bundledSkills)[number]): string {
  const entry = skill.files.find((file) => file.path === 'SKILL.md')

  if (!entry)
    throw new Error(`Missing SKILL.md in ${skill.pack}/${skill.path}.`)

  const text = Buffer.from(entry.data, 'base64')
    .toString('utf8')
    .replaceAll('\r\n', '\n')

  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1]

  const metadata: unknown =
    frontmatter === undefined ? undefined : Bun.YAML.parse(frontmatter)

  if (
    !record(metadata) ||
    typeof metadata.name !== 'string' ||
    typeof metadata.description !== 'string' ||
    !metadata.description.trim()
  )
    throw new Error(
      `Expected skill name and description in ${skill.pack}/${skill.path}.`,
    )

  const names = skill.files.map(({ path }) => `- \`${path}\``).join('\n')
  const command = `atlas skill add ${skill.pack}@${skill.version} --name ${posix.basename(skill.path)}`

  return [
    `### \`${metadata.name}\``,
    metadata.description.trim(),
    fence(command, 'sh'),
    'Installed files',
    names,
    fence(text, 'markdown'),
  ].join('\n\n')
}

export function packPages(): Record<string, string> {
  const files: Record<string, string> = {}
  const descriptors = bundledDescriptors.map(({ descriptor }) => descriptor)
  const names = Object.values(groups).flat()
  const catalogNames = new Set<string>(descriptors.map(({ name }) => name))

  if (
    new Set(names).size !== names.length ||
    catalogNames.size !== names.length ||
    names.some((name) => !catalogNames.has(name))
  ) {
    throw new Error(
      'Group each bundled pack exactly once in scripts/docs/packs.ts.',
    )
  }

  const sections: string[] = []

  for (const [group, packs] of Object.entries(groups)) {
    const entries: string[] = []

    for (const name of packs) {
      const versions = descriptors
        .filter((pack) => pack.name === name)
        .map(({ version }) => version)

      const { description, content } = packPagesFor(name, versions)

      files[`packs/${name}.md`] = content
      entries.push(`- ${pageLink(name, `packs/${name}`)}. ${description}`)
    }

    sections.push(`## ${group}\n\n${entries.join('\n')}`)
  }

  files['packs/index.md'] = page(
    'Pack catalog',
    'Browse the packs bundled with Mivern Atlas and read their rules and skills.',
    [
      'These packs ship with Atlas. Choose a pack for the work it describes and add it from your project root. Each page lists the versions in the build, the latest rules and any bundled skills.',
      ...sections,
    ].join('\n\n'),
  )

  files['packs/meta.json'] = navigation('Packs', ['index', ...names])

  return files
}
