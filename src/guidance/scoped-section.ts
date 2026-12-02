import { type CommandScope } from '../output/index.ts'
import { readSection, sectionBegin, sha256 } from './sections.ts'

export type SectionInsertion = { prefix: string; gap: string; newline: string }

const projectScope: CommandScope = { scope: 'project', flags: '' }

export function sectionInsertion(
  current: Buffer | undefined,
  rendered: Buffer,
  file: string,
  folder: string,
): SectionInsertion | undefined {
  const prefix = current ?? Buffer.alloc(0)

  const { start, finish } = readSection(rendered, file, projectScope, {
    folder,
  })!

  // The file Atlas just replaced may hold an edited section that equals the
  // rendered one, which sync accepts. It still had a section to replace.
  const header = rendered
    .subarray(start, finish)
    .toString('latin1')
    .split(/\r?\n/, 1)[0]!

  if (
    readSection(prefix, file, projectScope, {
      folder,
      rendered: sectionBegin.exec(header)?.[1],
    })
  )
    return

  return {
    prefix: sha256(prefix),
    gap: rendered.subarray(prefix.length, start).toString('latin1'),
    newline: rendered.subarray(finish).toString('latin1'),
  }
}

export function removeScopedSection(
  current: Buffer,
  file: string,
  folder: string,
  insertion?: SectionInsertion,
) {
  const location = readSection(current, file, projectScope, { folder })

  if (!location) return current

  let prefix = current.subarray(0, location.start)
  let suffix = current.subarray(location.finish)

  if (insertion) {
    const original = prefix.subarray(0, prefix.length - insertion.gap.length)

    if (
      prefix.subarray(original.length).toString('latin1') === insertion.gap &&
      sha256(original) === insertion.prefix
    ) {
      prefix = original

      if (
        suffix.subarray(0, insertion.newline.length).toString('latin1') ===
        insertion.newline
      )
        suffix = suffix.subarray(insertion.newline.length)
    }
  }

  return Buffer.concat([prefix, suffix])
}
