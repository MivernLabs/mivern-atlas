import {
  lstatSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, dirname, join, posix, resolve } from 'node:path'
import { guidanceDigest, readCachedPack, writeCachedPack } from './lock.ts'
import { isResourcePath } from './descriptor.ts'
import { fileIdentity, readOptional, replaceFile, writePath } from './files.ts'
import { anchorRoute, tryPhysicalPath, type PathValue } from './paths.ts'
import { atlasDirectory, validateAtlasState } from './destinations.ts'
import { coverSkillDirs, isHostId, type Scope } from './host-targets.ts'
import { type HostId } from './hosts.ts'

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
type State = {
  selections: Record<string, SkillSelection>
  pins: Record<string, SkillPin>
  legacyRoutes?: boolean
  foreignRoutes?: number
}
export const maxFiles = 512
export const maxBytes = 16 * 1024 * 1024
export const skillLimitMessage = 'Skill exceeds 512 files or 16 MiB.'
// Base64 expansion, per-resource padding and JSON metadata.
const maxBundleBytes = Math.ceil(maxBytes / 3) * 4 + maxFiles * 8192
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const sha = /^[a-f0-9]{64}$/

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readMap<T>(
  path: string,
  key: string,
  validate: (value: unknown) => value is T,
): Record<string, T> {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) return {}
  if (!info.isFile()) throw new Error(`${path} must be a regular file.`)
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(`${path} is not valid JSON.`)
  }
  if (
    !record(data) ||
    data.schema !== 1 ||
    Object.keys(data).length !== 2 ||
    !record(data[key])
  ) {
    throw new Error(`${path} must contain schema 1 and a ${key} object.`)
  }
  const pairs: [string, T][] = []
  for (const [name, item] of Object.entries(data[key])) {
    if (!skillName.test(name) || name.length > 64 || !validate(item))
      throw new Error(`Invalid skill entry "${name}" in ${path}.`)
    pairs.push([name, item])
  }
  return Object.fromEntries(pairs)
}

function optionalText(value: unknown) {
  return value === undefined || (typeof value === 'string' && value.length > 0)
}

function selection(value: unknown): value is SkillSelection {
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

function pin(value: unknown, personal: boolean): value is SkillPin {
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

export function personalSkillSource(
  home: PathValue,
  source: string,
  from?: string,
) {
  if (source.startsWith('path:') && isAbsolute(source.slice(5)))
    return `path:${anchorRoute(home, source.slice(5))}`
  if (source.startsWith('catalog:')) {
    const separator = source.lastIndexOf(':')
    const catalog = source.slice(8, separator)
    if (isAbsolute(catalog) || (from && isAbsolute(from))) {
      return `catalog:${anchorRoute(home, resolve(from ?? home.written, catalog))}${source.slice(separator)}`
    }
  }
  return source
}

export function personalSelection(
  home: PathValue,
  selected: SkillSelection,
): SkillSelection {
  const selection = { ...selected }
  if (isAbsolute(selection.request)) {
    // A route with no folder in common with the home, such as one on another drive, stays absolute.
    const route = anchorRoute(home, selection.request)
    selection.request = isAbsolute(route) ? route : './' + route
  }
  if (selection.from && isAbsolute(selection.from))
    selection.from = anchorRoute(home, selection.from)
  return selection
}

export function selectionDigest({
  request,
  ref,
  path,
  name,
  from,
}: SkillSelection) {
  return guidanceDigest(JSON.stringify([request, ref, path, name, from]))
}

function writeJson(
  path: string,
  key: string,
  items: Record<string, unknown>,
  beforeRename: () => void,
) {
  const sorted = Object.fromEntries(
    Object.keys(items)
      .sort()
      .map((name) => [name, items[name]]),
  )
  const next = JSON.stringify({ schema: 1, [key]: sorted }, null, 2) + '\n'
  if (readOptional(path) !== next) replaceFile(path, next, beforeRename)
}

export class SkillState {
  #root: PathValue
  #scope: SkillScope
  #directory: string
  #manifest: string
  #lock: string
  #cache: string
  constructor(root: PathValue, scope: SkillScope) {
    this.#root = root
    this.#scope = scope
    this.#directory = atlasDirectory(root.resolved)
    const config = scope === 'user' ? this.#directory : root.resolved
    this.#manifest = join(config, 'atlas.skills.json')
    this.#lock = join(config, 'atlas.skills.lock.json')
    this.#cache = join(this.#directory, 'skill-cache')
  }

  read(): State {
    this.#validatePaths()
    const manifest = writePath(
      this.#root,
      this.#manifest,
      this.#scope === 'user',
    )
    const lock = writePath(this.#root, this.#lock, this.#scope === 'user')
    if (manifest === lock)
      throw new Error(
        `The skill manifest and lock resolve to the same file at ${manifest}.`,
      )
    const selections = readMap(manifest, 'skills', selection)
    const pins = readMap(lock, 'skills', (value): value is SkillPin =>
      pin(value, this.#scope === 'user'),
    )
    const routes = readMap(
      this.#routes,
      'skills',
      (value): value is InstallPath[] =>
        Array.isArray(value) && value.every(installPath),
    )
    const user = this.#scope === 'user'
    let legacyRoutes = false
    let foreignRoutes = 0
    for (const [name, pin] of Object.entries(pins)) {
      const portable = pin.paths?.flatMap(
        ({ requested, destination, ...receipt }) => {
          if (user || Object.keys(receipt).length > 0) legacyRoutes = true
          const route = {
            requested: this.#localRoute(requested),
            destination: this.#localRoute(destination, true),
          }
          if (installPath(route)) return [route]
          foreignRoutes++
          return []
        },
      )
      const local = Object.hasOwn(routes, name) ? routes[name]! : undefined
      if (!local) {
        pin.paths = portable
        continue
      }
      pin.paths = [
        ...local,
        ...(portable ?? []).filter(
          (route) =>
            !local.some(
              ({ requested, destination }) =>
                route.requested === requested &&
                route.destination === destination,
            ),
        ),
      ]
    }
    return { selections, pins, legacyRoutes, foreignRoutes }
  }

  // Legacy records hold absolute paths, possibly spelled through another form of
  // the home. A host route keeps its recorded spelling below the home so it still
  // names a host folder. A destination names the place Atlas wrote, so it is resolved.
  #localRoute(path: string, destination = false) {
    if (!isAbsolute(path)) return path
    const route = anchorRoute(
      this.#root,
      destination ? (tryPhysicalPath(path) ?? path) : path,
    )
    return statePath(route) ? route : undefined
  }

  #validatePaths = () => {
    validateAtlasState(this.#root.resolved, this.#scope === 'user')
  }

  get #routes() {
    return join(this.#directory, 'skill-installs.json')
  }

  get writeLock() {
    return join(this.#directory, '.skill-write-lock')
  }

  async withWrite<T>(action: () => T | Promise<T>): Promise<T> {
    this.#validatePaths()
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 })
    const lock = this.writeLock
    try {
      mkdirSync(lock)
    } catch (error) {
      if (lstatSync(lock, { throwIfNoEntry: false })) {
        throw new Error(
          'Atlas has a skill write lock. If the install was interrupted, confirm no Atlas process is writing before removing .atlas/.skill-write-lock.',
        )
      }
      throw error
    }
    const identity = fileIdentity(lock)
    try {
      return await action()
    } finally {
      if (
        lstatSync(this.#directory, { throwIfNoEntry: false })?.isDirectory() &&
        fileIdentity(lock) === identity
      )
        rmdirSync(lock)
    }
  }

  writePins(pins: State['pins'], selections: State['selections']) {
    this.#validatePaths()
    const user = this.#scope === 'user'
    const lock = writePath(this.#root, this.#lock, user)
    const local = Object.fromEntries(
      Object.entries(pins).flatMap(([name, { paths }]) =>
        paths === undefined ? [] : [[name, paths]],
      ),
    )
    if (Object.keys(local).length > 0)
      writeJson(this.#routes, 'skills', local, this.#validatePaths)
    const portable = Object.fromEntries(
      Object.entries(pins).map(([name, { paths, ...pin }]) => {
        if (user || paths === undefined) return [name, pin]
        const dirs = Object.hasOwn(selections, name)
          ? coverSkillDirs(selections[name]!.hosts, 'project')
          : []
        return [
          name,
          {
            ...pin,
            paths: paths
              .filter(({ requested }) => dirs.includes(dirname(requested)))
              .map(({ requested, destination }) => ({
                requested,
                destination,
              })),
          },
        ]
      }),
    )
    writeJson(lock, 'skills', portable, this.#validatePaths)
  }

  write(state: State) {
    this.#validatePaths()
    const manifest = writePath(
      this.#root,
      this.#manifest,
      this.#scope === 'user',
    )
    this.writePins(state.pins, state.selections)
    writeJson(manifest, 'skills', state.selections, this.#validatePaths)
  }

  encode(skill: Skill, sha256: string, selection: SkillSelection) {
    const text = JSON.stringify(
      [...skill.files]
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map(({ path, bytes, executable }) => [
          path,
          Buffer.from(bytes).toString('base64'),
          executable,
        ]),
    )
    const pin: SkillPin = {
      source: skill.source,
      ...(skill.revision === undefined ? {} : { revision: skill.revision }),
      sha256,
      cache: guidanceDigest(text),
      selection: selectionDigest(selection),
    }
    return { pin, text }
  }

  cache(pin: SkillPin, text: string) {
    this.#validatePaths()
    const info = lstatSync(this.#cache, { throwIfNoEntry: false })
    if (info && !info.isDirectory())
      throw new Error('.atlas/skill-cache must be a real directory.')
    if (!info) mkdirSync(this.#cache, { mode: 0o700 })
    const ignore = join(this.#cache, '.gitignore')
    if (!lstatSync(ignore, { throwIfNoEntry: false }))
      writeFileSync(ignore, '*\n', { flag: 'wx' })
    writeCachedPack(
      this.#cache,
      { version: '1.0.0', source: pin.source, sha256: pin.cache },
      text,
      maxBundleBytes,
    )
  }

  cached(pin: SkillPin): Skill | undefined {
    const data = readCachedPack(
      this.#cache,
      { version: '1.0.0', source: pin.source, sha256: pin.cache },
      maxBundleBytes,
    )
    if (data === undefined) return undefined
    const value: unknown = JSON.parse(data)
    if (!Array.isArray(value) || value.length > maxFiles)
      throw new Error('Invalid cached skill bundle.')
    const files: SkillFile[] = value.map((item: unknown) => {
      if (
        !Array.isArray(item) ||
        item.length !== 3 ||
        typeof item[0] !== 'string' ||
        !isResourcePath(item[0]) ||
        item[0] === '.atlas-skill.json' ||
        item[0].split('/').includes('.git') ||
        typeof item[1] !== 'string' ||
        typeof item[2] !== 'boolean'
      )
        throw new Error('Invalid cached skill resource.')
      return {
        path: item[0],
        bytes: Buffer.from(item[1], 'base64'),
        executable: item[2],
      }
    })
    if (files.reduce((bytes, file) => bytes + file.bytes.length, 0) > maxBytes)
      throw new Error(skillLimitMessage)
    return { source: pin.source, revision: pin.revision, files }
  }
}
