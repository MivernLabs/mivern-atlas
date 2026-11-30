import { createHash } from 'node:crypto'
import { AtlasError } from '../errors/index.ts'
import { mark } from '../output/index.ts'
import { portablePath } from '../files/index.ts'
import { type Scope } from '../hosts/index.ts'
import { rulesLabel } from './rules.ts'

const oldHeader = /^<!-- atlas-generated: sha256=([a-f0-9]{64}) -->\n/

const begin = /^<!-- atlas:begin sha256=([^ ]*) -->$/

const end = '<!-- atlas:end -->'

const bom = Buffer.from([0xef, 0xbb, 0xbf])

const oldRouter =
  '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n'

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

export function normalize(text: string): string {
  return text.replaceAll('\r\n', '\n')
}

export function assertLegacyGuidance(markdown: string): void {
  const current = normalize(markdown)
  const match = oldHeader.exec(current)

  if (match === null || sha256(current.slice(match[0].length)) !== match[1]) {
    throw new Error(
      '.atlas/AGENTS.md has local edits or is unmanaged. Move it to a backup path, copy any intended instructions to your root AGENTS.md, then run atlas sync.',
    )
  }
}

function markerLines(text: string) {
  return [...text.matchAll(/^<!-- atlas:(?:begin|end)\b[^\r\n]*/gm)]
}

export function section(body: string): string {
  if (markerLines(body).length)
    throw new Error(
      'Guidance contains reserved Atlas section markers. Remove them from the authored rules or pack.',
    )

  return `<!-- atlas:begin sha256=${sha256(body)} -->\n${body}${end}`
}

export const geminiImport = section('@AGENTS.md\n')

// A section is unedited when its body matches the checksum in its header.
// Sync also accepts a body that matches the checksum of the section it renders
// now, given as rendered: replacing that body loses no text, which is how
// edits moved into the rule files clear the edit check.
function readSection(
  content: Buffer,
  file: string,
  scope: Scope,
  options: { folder?: string; rendered?: string } = {},
) {
  // Latin-1 gives the marker scan byte offsets, including when authored text
  // contains multibyte characters or bytes that cannot be decoded as UTF-8.
  const text = content.toString('latin1')
  const offset = bomLength(content)
  const markers = markerLines(text.slice(offset))

  if (markers.length === 0) return undefined

  const [first, last] = markers
  const opening = first && begin.exec(first[0])

  if (markers.length !== 2 || !opening || last?.[0] !== end) {
    throw new Error(
      `Duplicate or unbalanced Atlas section markers in ${portablePath(file)}.`,
    )
  }

  const start = first!.index + offset
  const bodyStart = text.indexOf('\n', start) + 1
  const endStart = last.index + offset
  const finish = endStart + end.length

  const body = sha256(
    Buffer.from(normalize(text.slice(bodyStart, endStart)), 'latin1'),
  )

  if (body !== opening[1] && body !== options.rendered) {
    const command = `atlas sync${scope === 'user' ? ' --scope user' : ''}`

    throw new GuidanceEditError(
      portablePath(file),
      `${rulesLabel(scope, options.folder)}/*.md`,
      command,
    )
  }

  return { start, finish }
}

export class GuidanceEditError extends AtlasError {
  readonly problem: string

  constructor(
    file: string,
    readonly rulePattern: string,
    readonly command: string,
  ) {
    const problem = `The Atlas section in ${file} was edited.`

    super('guidance-edited', problem, {
      diagnosticMessage: `${problem} Move those edits into ${rulePattern}, then run ${command}. Sync replaces the section once the rules render the same text. To discard the edits instead, delete the lines from <!-- atlas:begin to <!-- atlas:end --> and run ${command}.`,
      why: 'Atlas owns the text between its markers and will not overwrite your edits.',
      next: [
        [
          'Move those edits into ',
          mark('path', rulePattern),
          ', then run ',
          mark('command', command),
          '. Sync replaces the section once the rules render the same text.',
        ],
        [
          'To discard the edits instead, delete the lines from <!-- atlas:begin to <!-- atlas:end --> and run ',
          mark('command', command),
          '.',
        ],
      ],
    })

    this.problem = problem
  }
}

export type GuidanceTarget = {
  path: string
  file: string
  section: string
  boundary?: string
  whole?: boolean
  folder?: string
}

function readTargetSection(
  { file, section, whole, folder }: GuidanceTarget,
  current: Buffer,
  scope: Scope,
): ReturnType<typeof readSection> {
  const offset = bomLength(current)

  const location = readSection(current, file, scope, {
    folder,
    rendered: begin.exec(section.split('\n', 1)[0]!)?.[1],
  })

  if (
    whole &&
    current.length > offset &&
    (!location ||
      location.start !== offset ||
      !/^(?:\r?\n)?$/.test(
        current.subarray(location.finish).toString('latin1'),
      ))
  ) {
    throw new Error(
      `${portablePath(file)} is reserved for Atlas guidance. Move local instructions to a separate rule file, then run atlas sync --scope user.`,
    )
  }

  return location
}

export function assertGuidanceUnedited(
  target: GuidanceTarget,
  current: Buffer | undefined,
  scope: Scope,
): void {
  if (current !== undefined) readTargetSection(target, current, scope)
}

export function bomLength(bytes: Buffer): number {
  return bytes.subarray(0, bom.length).equals(bom) ? bom.length : 0
}

export function planGuidance(
  target: GuidanceTarget,
  bytes: Buffer | undefined,
  scope: Scope,
  migrating = false,
) {
  return guidancePlan(target, bytes, scope, migrating).value
}

export function guidancePlan(
  target: GuidanceTarget,
  bytes: Buffer | undefined,
  scope: Scope,
  migrating = false,
): { newline: string; value: Buffer | undefined } {
  const current = bytes ?? Buffer.alloc(0)
  const offset = bomLength(current)

  const location = readTargetSection(target, current, scope)

  const originalSection = location
    ? current.subarray(location.start, location.finish)
    : current

  const newline = /\r?\n/.exec(originalSection.toString('latin1'))?.[0] ?? '\n'
  const rendered = Buffer.from(target.section.replaceAll('\n', newline))
  const authored = current.subarray(offset, location?.start ?? current.length)

  const removeRouter =
    migrating && normalize(authored.toString('latin1')) === oldRouter

  const prefix = removeRouter
    ? current.subarray(0, offset)
    : current.subarray(0, location?.start ?? current.length)

  if (location) {
    if (
      !removeRouter &&
      current.subarray(location.start, location.finish).equals(rendered)
    )
      return { newline, value: undefined }

    return {
      newline,
      value: Buffer.concat([
        prefix,
        rendered,
        current.subarray(location.finish),
      ]),
    }
  }

  const gap =
    prefix.length === offset ||
    /\r?\n[ \t]*\r?\n$/.test(prefix.toString('latin1'))
      ? ''
      : prefix.at(-1) === 10
        ? newline
        : newline + newline

  return {
    newline,
    value: Buffer.concat([
      prefix,
      Buffer.from(gap),
      rendered,
      Buffer.from(newline),
    ]),
  }
}

export type SectionInsertion = { prefix: string; gap: string; newline: string }

export function sectionInsertion(
  current: Buffer | undefined,
  rendered: Buffer,
  file: string,
  folder: string,
): SectionInsertion | undefined {
  const prefix = current ?? Buffer.alloc(0)
  const { start, finish } = readSection(rendered, file, 'project', { folder })!

  // The file Atlas just replaced may hold an edited section that equals the
  // rendered one, which sync accepts. It still had a section to replace.
  const header = rendered
    .subarray(start, finish)
    .toString('latin1')
    .split(/\r?\n/, 1)[0]!

  if (
    readSection(prefix, file, 'project', {
      folder,
      rendered: begin.exec(header)?.[1],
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
  const location = readSection(current, file, 'project', { folder })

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
