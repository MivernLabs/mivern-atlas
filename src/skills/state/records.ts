import { isAbsolute, posix } from 'node:path'
import { scopedCommandWith } from '../../output/index.ts'
import {
  NotRegularFile,
  portablePath,
  readStateText,
} from '../../files/index.ts'
import { type HostId, type Scope, isHostId } from '../../hosts/index.ts'
import { record } from '../../json/index.ts'
import { guidanceDigest } from '../../lock/index.ts'

export type SkillHost = HostId

export type SkillScope = Scope

export type SkillFile = { path: string; bytes: Uint8Array; executable: boolean }

export type Skill = { files: SkillFile[]; source: string; revision?: string }

export type SkillSelection = {
  request: string
  hosts: SkillHost[]
  fixedHosts?: true
  ref?: string
  path?: string
  name?: string
  from?: string
}

export type InstallPath = {
  requested: string
  destination: string
  // Atlas adopted the copy rather than creating it. Only this record, kept
  // in this machine's .atlas/skill-installs.json, shows who created a copy.
  adopted?: boolean
  identity?: string
  sha256?: string
  revision?: string
}

export type SkillPin = {
  source: string
  revision?: string
  sha256: string
  cache: string
  selection: string
  paths?: InstallPath[]
}

export type State = {
  selections: Record<string, SkillSelection>
  pins: Record<string, SkillPin>
  // This machine's install records from .atlas/skill-installs.json. Routes in
  // the lock travel with clones, so only these show what this machine installed.
  installs?: Record<string, InstallPath[]>
  // The routes the lock itself lists, as relative routes, for each entry that
  // has a paths list. In a personal lock they come only from versions before
  // 0.2.0. They help find copies and never show who created one.
  lockRoutes?: Record<string, InstallPath[]>
  legacyRoutes?: boolean
  foreignRoutes?: number
}

export const maxFiles = 512

export const maxBytes = 16 * 1024 * 1024

export const skillLimitMessage = 'Skill exceeds 512 files or 16 MiB.'

const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const sha = /^[a-f0-9]{64}$/

export function invalidSkillStateJson(path: string, cause?: unknown): Error {
  return new Error(`${portablePath(path)} is not valid JSON.`, { cause })
}

export function readMap<T>(
  path: string,
  key: string,
  validate: (value: unknown) => value is T,
): Record<string, T> {
  let text: string | undefined

  try {
    text = readStateText(path, (cause) => invalidSkillStateJson(path, cause))
  } catch (error) {
    if (!(error instanceof NotRegularFile)) throw error

    throw new Error(`${portablePath(path)} must be a regular file.`)
  }

  if (text === undefined) return {}

  let data: unknown

  try {
    data = JSON.parse(text)
  } catch (cause) {
    throw invalidSkillStateJson(path, cause)
  }

  if (
    !record(data) ||
    data.schema !== 1 ||
    Object.keys(data).length !== 2 ||
    !record(data[key])
  ) {
    throw new Error(
      `${portablePath(path)} must contain schema 1 and a ${key} object.`,
    )
  }

  const pairs: [string, T][] = []

  for (const [name, item] of Object.entries(data[key])) {
    if (!skillName.test(name) || name.length > 64 || !validate(item))
      throw new Error(`Invalid skill entry "${name}" in ${portablePath(path)}.`)

    pairs.push([name, item])
  }

  return Object.fromEntries(pairs)
}

function optionalText(value: unknown) {
  return value === undefined || (typeof value === 'string' && value.length > 0)
}

export function selection(value: unknown): value is SkillSelection {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      [
        'request',
        'hosts',
        'fixedHosts',
        'ref',
        'path',
        'name',
        'from',
      ].includes(key),
    ) &&
    typeof value.request === 'string' &&
    Boolean(value.request) &&
    Array.isArray(value.hosts) &&
    value.hosts.every(isHostId) &&
    (value.fixedHosts === undefined || value.fixedHosts === true) &&
    optionalText(value.ref) &&
    optionalText(value.path) &&
    optionalText(value.name) &&
    optionalText(value.from)
  )
}

export function statePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/[\\\0:]/.test(value) &&
    !isAbsolute(value) &&
    value
      .split('/')
      .every((part) => part !== '' && part !== '.' && part !== '..') &&
    posix.normalize(value) === value
  )
}

export function installPath(value: unknown): value is InstallPath {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      [
        'requested',
        'destination',
        'adopted',
        'identity',
        'sha256',
        'revision',
      ].includes(key),
    ) &&
    statePath(value.requested) &&
    statePath(value.destination) &&
    (value.adopted === undefined || typeof value.adopted === 'boolean') &&
    optionalText(value.identity) &&
    (value.sha256 === undefined ||
      (typeof value.sha256 === 'string' && sha.test(value.sha256))) &&
    optionalText(value.revision)
  )
}

function legacyInstallPath(value: unknown): value is InstallPath {
  const route = (path: unknown) =>
    statePath(path) ||
    (typeof path === 'string' && isAbsolute(path) && !/[\x00-\x1f]/.test(path))

  return (
    record(value) &&
    Object.keys(value).length === 2 &&
    route(value.requested) &&
    route(value.destination)
  )
}

export function pin(value: unknown, personal: boolean): value is SkillPin {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      ['source', 'revision', 'sha256', 'cache', 'selection', 'paths'].includes(
        key,
      ),
    ) &&
    typeof value.source === 'string' &&
    Boolean(value.source) &&
    optionalText(value.revision) &&
    typeof value.sha256 === 'string' &&
    sha.test(value.sha256) &&
    typeof value.cache === 'string' &&
    sha.test(value.cache) &&
    typeof value.selection === 'string' &&
    sha.test(value.selection) &&
    (value.paths === undefined ||
      (Array.isArray(value.paths) &&
        value.paths.every(
          (path) => installPath(path) || (personal && legacyInstallPath(path)),
        )))
  )
}

export function selectionDigest({
  request,
  ref,
  path,
  name,
  from,
}: SkillSelection): string {
  return guidanceDigest(JSON.stringify([request, ref, path, name, from]))
}

// This machine's install records for a skill.
export function installRecords(
  state: Pick<State, 'installs'>,
  name: string,
): InstallPath[] | undefined {
  const { installs = {} } = state

  return Object.hasOwn(installs, name) ? installs[name] : undefined
}

// The lock entry recorded for this selection, or undefined when the entry is
// missing or was recorded for another request.
export function matchingPin(
  state: Pick<State, 'pins'>,
  name: string,
  selected: SkillSelection,
): SkillPin | undefined {
  const locked = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined

  return locked?.selection === selectionDigest(selected) ? locked : undefined
}

// The lock entry recorded for a selection. A missing entry, or one recorded
// for another request, stops sync and fails doctor with the same next step.
export function lockedPin(
  state: Pick<State, 'pins'>,
  name: string,
  selected: SkillSelection,
  flags: string | undefined,
): SkillPin {
  const locked = matchingPin(state, name, selected)

  if (!locked) {
    const add = scopedCommandWith('atlas skill add', flags, [
      'its pinned source',
      'hosts',
    ])

    throw new Error(`Missing or stale lock for skill "${name}". Rerun ${add}.`)
  }

  return locked
}
