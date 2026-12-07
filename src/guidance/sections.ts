import { createHash } from 'node:crypto'
import { AtlasError } from '../errors/index.ts'
import {
  type CommandScope,
  mark,
  scopedCommand,
  scopedCommandParts,
} from '../output/index.ts'
import {
  countLineFeeds,
  decodeStateText,
  lineEnding,
  toLf,
  portablePath,
} from '../files/index.ts'
import { oldRouter } from './legacy-router.ts'
import { rulesLabel } from './rules.ts'

const legacyMarker = '<!-- atlas-generated:'
const oldHeader = new RegExp(`^${legacyMarker} sha256=([a-f0-9]{64}) -->\\n`)

export const sectionBegin = /^<!-- atlas:begin sha256=([^ ]*) -->$/

const end = '<!-- atlas:end -->'

const bom = Buffer.from([0xef, 0xbb, 0xbf])

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

export function assertLegacyGuidance(bytes: Uint8Array, path: string): void {
  const invalid = (cause?: unknown) =>
    new Error(
      '.atlas/AGENTS.md has local edits or is unmanaged. Run atlas import to preview unmanaged instructions. Move the legacy file to a backup path, then run atlas sync.',
      { cause },
    )

  const current = toLf(decodeStateText(bytes, path, invalid))
  const match = oldHeader.exec(current)

  if (match === null || sha256(current.slice(match[0].length)) !== match[1]) {
    throw invalid()
  }
}

function markerLines(text: string) {
  return [...text.matchAll(/^<!-- atlas:(?:begin|end)\b[^\r\n]*/gm)]
}

export function assertNoSectionMarkers(body: string): void {
  if (markerLines(body).length)
    throw new Error(
      'Guidance contains reserved Atlas section markers. Remove them from the authored rules or pack.',
    )
}

export function section(body: string): string {
  assertNoSectionMarkers(body)

  return `<!-- atlas:begin sha256=${sha256(body)} -->\n${body}${end}`
}

export const geminiImport = section('@AGENTS.md\n')

type SectionLocation = {
  start: number
  bodyStart: number
  endStart: number
  finish: number
  checksum: string | undefined
}

export function sectionLocation(
  content: Buffer,
  file: string,
): SectionLocation | undefined {
  // Latin-1 gives the marker scan byte offsets, including when authored text
  // contains multibyte characters or bytes that cannot be decoded as UTF-8.
  const text = content.toString('latin1')
  const offset = bomLength(content)
  const markers = markerLines(text.slice(offset))

  if (markers.length === 0) return undefined

  const [first, last] = markers
  const opening = first && sectionBegin.exec(first[0])

  if (markers.length !== 2 || !opening || last?.[0] !== end) {
    throw new Error(
      `Duplicate or unbalanced Atlas section markers in ${portablePath(file)}.`,
    )
  }

  const start = first!.index + offset
  const bodyStart = text.indexOf('\n', start) + 1
  const endStart = last.index + offset
  const finish = endStart + end.length

  return { start, bodyStart, endStart, finish, checksum: opening[1] }
}

export function isLegacyGenerated(text: string): boolean {
  const content = toLf(text).trim()

  return content.startsWith(legacyMarker) || content === oldRouter.trimEnd()
}

// Sync accepts a changed section when its body already matches the rendered rules.
export function readSection(
  content: Buffer,
  file: string,
  command: CommandScope,
  options: { folder?: string; rendered?: string } = {},
) {
  const location = sectionLocation(content, file)

  if (location === undefined) return undefined

  const { start, bodyStart, endStart, finish, checksum } = location

  const body = sha256(
    Buffer.from(
      toLf(content.toString('latin1', bodyStart, endStart)),
      'latin1',
    ),
  )

  if (body !== checksum && body !== options.rendered) {
    throw new GuidanceEditError(
      portablePath(file),
      `${rulesLabel(command.scope, options.folder)}/*.md`,
      command.flags,
    )
  }

  return { start, finish }
}

export class GuidanceEditError extends AtlasError {
  readonly problem: string

  constructor(
    readonly file: string,
    readonly rulePattern: string,
    readonly flags: string | undefined,
  ) {
    const problem = `The Atlas section in ${file} was edited.`
    const command = scopedCommand('atlas sync', flags)
    const step = scopedCommandParts('atlas sync', flags)

    super('guidance-edited', problem, {
      diagnosticMessage: `${problem} Move those edits into ${rulePattern}, then run ${command}. Sync replaces the section once the rules render the same text. To discard the edits instead, delete the lines from <!-- atlas:begin to <!-- atlas:end --> and run ${command}.`,
      why: 'Atlas owns the text between its markers and will not overwrite your edits.',
      next: [
        [
          'Move those edits into ',
          mark('path', rulePattern),
          ', then run ',
          ...step,
          '. Sync replaces the section once the rules render the same text.',
        ],
        [
          'To discard the edits instead, delete the lines from <!-- atlas:begin to <!-- atlas:end --> and run ',
          ...step,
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
  command: CommandScope,
): ReturnType<typeof readSection> {
  const offset = bomLength(current)

  const location = readSection(current, file, command, {
    folder,
    rendered: sectionBegin.exec(section.split('\n', 1)[0]!)?.[1],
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
      `${portablePath(file)} is reserved for Atlas guidance. Move local instructions to a separate rule file, then run ${scopedCommand('atlas sync', command.flags)}.`,
    )
  }

  return location
}

export function assertGuidanceUnedited(
  target: GuidanceTarget,
  current: Buffer | undefined,
  command: CommandScope,
): void {
  if (current !== undefined) readTargetSection(target, current, command)
}

export function bomLength(bytes: Buffer): number {
  return bytes.subarray(0, bom.length).equals(bom) ? bom.length : 0
}

export function planGuidance(
  target: GuidanceTarget,
  bytes: Buffer | undefined,
  command: CommandScope,
  migrating = false,
) {
  return guidancePlan(target, bytes, command, migrating).value
}

export function guidancePlan(
  target: GuidanceTarget,
  bytes: Buffer | undefined,
  command: CommandScope,
  migrating = false,
): {
  newline: string
  value: Buffer | undefined
  sectionBytes: { current: number; projected: number }
  owned?: {
    before: Buffer | undefined
    after: Buffer
    linesBefore: { old: number; new: number }
  }
} {
  const current = bytes ?? Buffer.alloc(0)
  const offset = bomLength(current)

  const location = readTargetSection(target, current, command)

  const originalSection = location
    ? current.subarray(location.start, location.finish)
    : current

  const newline = lineEnding(originalSection.toString('latin1'))
  const rendered = Buffer.from(target.section.replaceAll('\n', newline))
  const authored = current.subarray(offset, location?.start ?? current.length)

  const removeRouter =
    migrating && toLf(authored.toString('latin1')) === oldRouter

  const prefix = removeRouter
    ? current.subarray(0, offset)
    : current.subarray(0, location?.start ?? current.length)

  if (location) {
    const suffix = current.subarray(location.finish)

    // The closing marker's line ending belongs to the managed section.
    const ending =
      /^(?:\r\n|\n)/.exec(suffix.subarray(0, 2).toString('latin1'))?.[0] ?? ''

    const ownedEnding = Buffer.from(ending)
    const currentSectionBytes = originalSection.length + ownedEnding.length

    if (
      !removeRouter &&
      toLf(originalSection.toString('latin1')) ===
        Buffer.from(target.section).toString('latin1')
    )
      return {
        newline,
        value: undefined,
        sectionBytes: {
          current: currentSectionBytes,
          projected: currentSectionBytes,
        },
      }

    return {
      newline,
      sectionBytes: {
        current: currentSectionBytes,
        projected: rendered.length + ownedEnding.length,
      },
      owned: {
        before: current.subarray(
          location.start,
          location.finish + ownedEnding.length,
        ),
        after: Buffer.concat([rendered, ownedEnding]),
        linesBefore: {
          old: countLineFeeds(current.subarray(0, location.start)),
          new: countLineFeeds(prefix),
        },
      },
      value: Buffer.concat([prefix, rendered, suffix]),
    }
  }

  const gap =
    prefix.length === offset ||
    /\r?\n[ \t]*\r?\n$/.test(prefix.toString('latin1'))
      ? ''
      : prefix.at(-1) === 10
        ? newline
        : newline + newline

  const appended = Buffer.concat([
    Buffer.from(gap),
    rendered,
    Buffer.from(newline),
  ])

  // The first line break can terminate authored prose. The diff starts on
  // the next line and includes any blank separator that Atlas adds there.
  const terminatesPrefix = prefix.length > offset && prefix.at(-1) !== 10

  return {
    newline,
    sectionBytes: { current: 0, projected: rendered.length + newline.length },
    owned: {
      before: undefined,
      after: appended.subarray(terminatesPrefix ? newline.length : 0),
      linesBefore: {
        old:
          countLineFeeds(current) +
          (current.length > offset && current.at(-1) !== 10 ? 1 : 0),
        new: countLineFeeds(prefix) + Number(terminatesPrefix),
      },
    },
    value: Buffer.concat([prefix, appended]),
  }
}
