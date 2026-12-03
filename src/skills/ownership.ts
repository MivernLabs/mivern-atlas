import { basename, dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { AtlasError } from '../errors/index.ts'
import { mark, scopedCommand } from '../output/index.ts'
import {
  portablePath,
  type PathValue,
  stat,
  readBytes,
  fileIdentity,
  atlasDirectory,
} from '../files/index.ts'
import { type SkillPin, personalSkillSource } from './state/index.ts'
import {
  digest,
  matchingCopy,
  marker,
  UnsupportedSkillResource,
} from './resources.ts'
import { readBundle } from './state/bundle-cache.ts'

export type InstalledPin = Pick<SkillPin, 'source' | 'revision' | 'sha256'>

export type CopyPin = InstalledPin & {
  cache?: string
  files?: readonly { path: string }[]
  tree?: readonly { path: string; digest?: string; cache?: true }[]
}

export function withPinFiles(
  pin: CopyPin,
  loaded: { sha256: string; skill: { files: readonly { path: string }[] } },
): CopyPin {
  return pin.sha256 === loaded.sha256
    ? { ...pin, files: loaded.skill.files }
    : pin
}

// A copy's checksum stays authoritative even when the bundle is absent.
export function pinnedFiles(
  root: PathValue | undefined,
  pin: CopyPin | undefined,
): ReadonlySet<string> | undefined {
  if (pin?.tree)
    return new Set(
      pin.tree
        .filter((entry) => entry.digest !== undefined && !entry.cache)
        .map(({ path }) => path),
    )

  if (pin?.files) return new Set(pin.files.map(({ path }) => path))

  if (root === undefined || pin?.cache === undefined) return undefined

  try {
    const cache = join(atlasDirectory(root.resolved), 'skill-cache')
    const skill = readBundle(cache, { ...pin, cache: pin.cache })

    if (skill && digest(skill.files) === pin.sha256)
      return new Set(skill.files.map(({ path }) => path))
  } catch {
    // A bad bundle cannot tell us which bytecode the pin shipped.
  }
}

// The ownership file Atlas writes in each copy, in the form Atlas 0.2.0
// wrote. It names the pin and grants no deletion authority, because commits,
// clones and profile copies carry it to folders Atlas did not create.
export function markerText({ source, revision, sha256 }: InstalledPin): string {
  return JSON.stringify({ source, revision, sha256 }) + '\n'
}

// Whether the ownership file holds exactly the bytes Atlas writes for this
// pin. A decoded comparison would accept an invalid byte that decodes to the
// same replacement character as the source path.
function writtenMarker(target: string, pin: Parameters<typeof markerText>[0]) {
  return (
    readBytes(join(target, marker))?.equals(Buffer.from(markerText(pin))) ===
    true
  )
}

function parseMarker(bytes: Buffer): InstalledPin | null {
  if (!isUtf8(bytes)) return null

  let data: unknown

  try {
    data = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) return null

    throw error
  }

  if (data === null || typeof data !== 'object' || Array.isArray(data))
    return null

  const pin = data as Record<string, unknown>

  if (
    typeof pin.source !== 'string' ||
    !pin.source ||
    typeof pin.sha256 !== 'string' ||
    !pin.sha256 ||
    (pin.revision !== undefined && typeof pin.revision !== 'string')
  )
    return null

  return pin as InstalledPin
}

// A malformed marker returns null. A denied read stops the command with
// the path that needs access, because Atlas cannot show that it owns the copy.
export function ownershipAt(target: string, user: boolean) {
  const path = join(target, marker)
  const folder = readable(dirname(target), () => stat(target))

  const info = folder?.isDirectory()
    ? readable(target, () => stat(path))
    : undefined

  if (!info || !info.isFile() || (user && info.nlink > 1)) return undefined

  return readMarker(path)
}

export function readMarker(path: string): InstalledPin | null {
  return parseMarker(readable(path, () => readFileSync(path)))
}

// Windows reports a denied read as EPERM.
const refusals = new Set(['EACCES', 'EPERM'])

// The error Atlas reports when the system refuses to read a skill copy or
// its ownership file.
export function readRefusedError(path: string, code: string): AtlasError {
  const shown = portablePath(path)

  return new AtlasError('read-refused', `Atlas cannot read ${shown}.`, {
    why: `The system refused the read with ${code}.`,
    next: [
      ['Give your user read access to ', mark('path', shown), ', then rerun.'],
    ],
  })
}

function readable<T>(path: string, read: () => T): T {
  try {
    return read()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code === undefined || !refusals.has(code)) throw error

    throw readRefusedError(path, code)
  }
}

export function verifiedCopy(
  target: string,
  sha256: string | undefined,
  user: boolean,
  pinned?: () => ReadonlySet<string> | undefined,
  onMissingBundle?: () => void,
): boolean {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return false

  try {
    return (
      matchingCopy(
        target,
        sha256,
        'installed',
        user,
        pinned,
        onMissingBundle,
      ) !== undefined
    )
  } catch (error) {
    if (error instanceof UnsupportedSkillResource) return false

    throw error
  }
}

export const missingBundleMessage =
  'Doctor cannot verify its contents without the pinned skill bundle.'

// Sync, doctor and skill removal refuse an edited copy with the same advice.
export function localEditsMessage(
  target: string,
  action = 'reinstalling',
): string {
  return `"${portablePath(target)}" has local edits. Back it up before ${action}.`
}

// Whether an Atlas-managed copy differs from the checksum in its ownership file.
export function hasLocalEdits(
  target: string,
  user: boolean,
  pinned?: () => ReadonlySet<string> | undefined,
): boolean {
  const installed = ownershipAt(target, user)

  return (
    !!installed &&
    matchingCopy(target, installed.sha256, 'installed', user, pinned) ===
      undefined
  )
}

type MarkerCheck = {
  legacySource?: string
  catalogRoot?: string
  root?: PathValue
  onMissingBundle?: () => void
}

// Whether target holds the ownership file Atlas writes for this pin. It does
// not check the copy's other files.
export function matchingMarker(
  target: string,
  pin: CopyPin,
  home?: PathValue,
  options: MarkerCheck = {},
): boolean {
  return markerStatus(target, pin, home, options) === 'matching'
}

// A marker for another source confers no ownership. Without a pin, only the
// file's form shows whether it differs from what Atlas writes.
export function markerStatus(
  target: string,
  pin: CopyPin | undefined,
  home?: PathValue,
  options: MarkerCheck = {},
): 'unavailable' | 'foreign' | 'edited' | 'matching' {
  const installed = ownershipAt(target, home !== undefined)

  if (installed === undefined) return 'unavailable'
  if (installed === null) return 'edited'

  if (pin) {
    if (!matchesMarkerSource(installed, pin, home, options)) return 'foreign'

    if (
      installed.revision !== pin.revision ||
      installed.sha256 !== pin.sha256
    ) {
      return 'edited'
    }
  }

  return writtenMarker(target, installed) ? 'matching' : 'edited'
}

function matchesMarkerSource(
  installed: InstalledPin,
  pin: CopyPin,
  home: PathValue | undefined,
  options: MarkerCheck,
): boolean {
  const source =
    home === undefined
      ? installed.source
      : personalSkillSource(home, installed.source)

  const legacyCatalog =
    home &&
    options.catalogRoot &&
    personalSkillSource(home, installed.source, options.catalogRoot)

  return (
    source === pin.source ||
    legacyCatalog === pin.source ||
    installed.source === options.legacySource
  )
}

// Whether target is an unedited copy that Atlas published for this pin.
export function checkObsolete(
  target: string,
  pin: CopyPin,
  home?: PathValue,
  options: MarkerCheck = {},
): boolean {
  return (
    matchingMarker(target, pin, home, options) &&
    verifiedCopy(
      target,
      pin.sha256,
      home !== undefined,
      () => pinnedFiles(options.root ?? home, pin),
      options.onMissingBundle,
    )
  )
}

// Whether target is the folder a record names, with the files of pin, and an
// ownership file whose bytes differ from the ones Atlas writes.
export function editedMarker(
  target: string,
  pin: CopyPin,
  identity: string | undefined,
  home?: PathValue,
  options: MarkerCheck = {},
): boolean {
  return (
    identity !== undefined &&
    fileIdentity(target) === identity &&
    markerStatus(target, pin, home, options) === 'edited' &&
    verifiedCopy(
      target,
      pin.sha256,
      home !== undefined,
      () => pinnedFiles(options.root ?? home, pin),
      options.onMissingBundle,
    )
  )
}

export function editedMarkerNotice(markerPath: string, dryRun = false): string {
  return `The ${basename(markerPath)} file of the skill copy at ${portablePath(dirname(markerPath))} differs from the file Atlas writes for this copy. Atlas ${dryRun ? 'would keep' : 'keeps'} the copy.`
}

// A selected copy keeps its install record, so restoring the marker works.
export function editedMarkerMessage(
  target: string,
  flags: string | undefined,
): string {
  return `${editedMarkerNotice(join(target, marker))} Restore the file, or delete the copy and run ${scopedCommand('atlas sync', flags)} to install it again.`
}
