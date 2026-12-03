import { readStateText } from '../../files/index.ts'
import { record as isRecord } from '../../json/index.ts'
import {
  installPath,
  maxFiles,
  statePath,
  type InstallPath,
} from '../state/index.ts'
import { marker } from '../resources.ts'
import { type Tree, validTree } from './tree.ts'

// What a removal journal records about the copy it names, so that recovery
// repeats the checks skill remove made.
export type RemovalOwnership = {
  source: string
  revision?: string
  sha256: string
  cache?: string
  legacySource?: string
  catalogRoot?: string
}

export type SkillTransaction = {
  name: string
  route: InstallPath
  staging: string
  backup: string
  // Whether the install started as an update. Older journals omit it.
  updating?: boolean
  identity?: string
  // The files an install writes into its staging folder, saved with the
  // staging identity, so recovery can discard an unfinished staged copy.
  files?: string[]
  previous?: Tree
  // The update replaces files inside an adopted folder instead of replacing
  // the folder, so the folder stays the user's.
  inPlace?: true
  // An in-place update records here, before it deletes each entry the new
  // version drops, that entry's place in its deletion order. Recovery then
  // tells the update's deletions from the user's.
  deleting?: number
  cleaning?: true
  removal?: true
  ownership?: RemovalOwnership
  publication?: {
    tree: Tree
    source: string
    sha256: string
    revision?: string
    adopted: boolean
  }
  adoption?: { tree: Tree; source: string; sha256: string; revision?: string }
}

function invalidTransaction(label: string, cause?: unknown) {
  return new Error(
    `Cannot verify skill transaction record ${label}. Inspect it before running Atlas.`,
    { cause },
  )
}

export function readTransaction(
  file: string,
  label: string,
): SkillTransaction | undefined {
  const text = readStateText(
    file,
    (cause) => invalidTransaction(label, cause),
    label,
  )

  if (text === undefined) return

  let data: unknown

  try {
    data = JSON.parse(text)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    // A syntax error leaves data undefined so the shape check below names the file.
  }

  if (
    !isRecord(data) ||
    typeof data.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name) ||
    !installPath(data.route) ||
    !statePath(data.staging) ||
    !statePath(data.backup) ||
    (data.updating !== undefined && typeof data.updating !== 'boolean') ||
    (data.adoption !== undefined &&
      (data.updating === true || data.publication !== undefined)) ||
    (data.updating === true &&
      data.publication !== undefined &&
      data.previous === undefined) ||
    (data.updating === false && data.previous !== undefined) ||
    !optionalText(data.identity) ||
    (data.files !== undefined && !plannedFiles(data.files)) ||
    (data.previous !== undefined && !validTree(data.previous)) ||
    (data.inPlace !== undefined &&
      (data.inPlace !== true ||
        data.publication === undefined ||
        !validTree(data.previous))) ||
    (data.deleting !== undefined &&
      (typeof data.deleting !== 'number' ||
        !Number.isSafeInteger(data.deleting) ||
        data.deleting < 0 ||
        data.inPlace !== true)) ||
    (data.cleaning !== undefined && data.cleaning !== true) ||
    (data.removal !== undefined &&
      (data.removal !== true ||
        !validTree(data.previous) ||
        !removalOwnership(data.ownership) ||
        data.publication !== undefined ||
        data.adoption !== undefined ||
        data.updating !== undefined ||
        data.cleaning !== undefined)) ||
    (data.removal === undefined && data.ownership !== undefined) ||
    (data.publication !== undefined &&
      (!isRecord(data.publication) ||
        typeof data.publication.adopted !== 'boolean' ||
        !validCopy(data.publication) ||
        (data.inPlace === true &&
          !data.publication.tree.some(
            (entry) => entry.path === marker && entry.digest !== undefined,
          )))) ||
    (data.adoption !== undefined &&
      (!isRecord(data.adoption) || !validCopy(data.adoption)))
  ) {
    throw invalidTransaction(label)
  }

  return data as SkillTransaction
}

function validCopy(
  copy: Record<string, unknown>,
): copy is NonNullable<SkillTransaction['adoption']> {
  return (
    validTree(copy.tree) &&
    typeof copy.source === 'string' &&
    copy.source.length > 0 &&
    typeof copy.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(copy.sha256) &&
    optionalText(copy.revision)
  )
}

function optionalText(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length > 0)
}

function plannedFiles(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maxFiles + 1 &&
    new Set(value).size === value.length &&
    value.every(statePath)
  )
}

function removalOwnership(value: unknown): value is RemovalOwnership {
  return (
    isRecord(value) &&
    typeof value.source === 'string' &&
    value.source.length > 0 &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.sha256) &&
    (value.cache === undefined ||
      (typeof value.cache === 'string' &&
        /^[a-f0-9]{64}$/.test(value.cache))) &&
    optionalText(value.revision) &&
    optionalText(value.legacySource) &&
    optionalText(value.catalogRoot)
  )
}
