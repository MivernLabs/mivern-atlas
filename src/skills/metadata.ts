import { errorMessage } from '../errors/index.ts'
import { decodeStateText, portablePath } from '../files/index.ts'
import { type SkillFile } from './state/index.ts'

export function skillName(files: SkillFile[]): string {
  const root = files.find((file) => file.path === 'SKILL.md')

  if (!root) throw new Error('The skill directory is missing SKILL.md.')

  return declaredSkillName(root.bytes, root.label ?? root.path)
}

export function declaredSkillName(bytes: Uint8Array, label: string): string {
  const text = decodeStateText(bytes, label)
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')

  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1]

  if (frontmatter === undefined) {
    throw new Error('SKILL.md must start with YAML front matter.')
  }

  let value: unknown

  try {
    value = Bun.YAML.parse(frontmatter)
  } catch (cause) {
    const reason = errorMessage(cause).replace(/^YAML Parse error: /, '')

    throw new Error(
      `Cannot read ${portablePath(label)}. Its front matter is not valid YAML (${reason}). Fix the YAML between the --- lines, then rerun the command.`,
      { cause },
    )
  }

  if (
    !value ||
    typeof value !== 'object' ||
    !('name' in value) ||
    !('description' in value) ||
    typeof value.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name) ||
    value.name.length > 64 ||
    typeof value.description !== 'string' ||
    !value.description.trim()
  ) {
    throw new Error(
      'SKILL.md needs a lowercase skill name and a nonempty description.',
    )
  }

  return value.name
}
