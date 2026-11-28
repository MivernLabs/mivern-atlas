// This file stays above 300 lines until the split right after this change moves the bundle cache out.
import { join, isAbsolute, dirname } from 'node:path'
import { mkdirSync, lstatSync, rmdirSync, writeFileSync } from 'node:fs'
import {
  portablePath,
  readOptional,
  replaceFile,
  type PathValue,
  atlasDirectory,
  writePath,
  anchorRoute,
  tryPhysicalPath,
  validateAtlasState,
  fileIdentity,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  guidanceDigest,
  writeCachedPack,
  readCachedPack,
} from '../../lock/index.ts'
import { isResourcePath } from '../../catalog/index.ts'
import {
  maxBytes,
  maxFiles,
  type SkillScope,
  type State,
  readMap,
  selection,
  type SkillPin,
  pin,
  type InstallPath,
  installPath,
  statePath,
  type Skill,
  type SkillSelection,
  selectionDigest,
  type SkillFile,
  skillLimitMessage,
} from './records.ts'

// What a write saves. pins[name].paths gives the project lock its routes, and
// installs gives this machine's install records.
export type StateWrite = Pick<
  State,
  'selections' | 'pins' | 'installs' | 'lockRoutes'
>

// Base64 expansion, per-resource padding and JSON metadata.
const maxBundleBytes = Math.ceil(maxBytes / 3) * 4 + maxFiles * 8192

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
        `The skill manifest and lock resolve to the same file at ${portablePath(manifest)}.`,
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
    const lockRoutes: Record<string, InstallPath[]> = {}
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

      if (portable) lockRoutes[name] = portable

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

    return {
      selections,
      pins,
      installs: routes,
      lockRoutes,
      legacyRoutes,
      foreignRoutes,
    }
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

  get lock() {
    return this.#lock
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

  // Writes the lock and this machine's install records. The records come only
  // from installs, never from routes the lock lists, so a route from a clone
  // or an older version never becomes a record of this machine.
  writePins(state: StateWrite) {
    const { pins, selections, installs = {} } = state
    this.#validatePaths()
    const user = this.#scope === 'user'
    const lock = writePath(this.#root, this.#lock, user)

    const local = Object.fromEntries(
      Object.keys(pins).flatMap((name) =>
        Object.hasOwn(installs, name) ? [[name, installs[name]!]] : [],
      ),
    )

    // Rewrite existing records even when none remain, so a removed skill
    // leaves no install record behind.
    if (
      Object.keys(local).length > 0 ||
      lstatSync(this.#routes, { throwIfNoEntry: false })
    )
      writeJson(this.#routes, 'skills', local, this.#validatePaths)

    const portable = Object.fromEntries(
      Object.entries(pins).map(([name, { paths, ...pin }]) => {
        if (user) {
          const kept = this.#legacyRoutes(state, name, local[name])

          return [name, kept.length > 0 ? { ...pin, paths: kept } : pin]
        }

        if (paths === undefined) return [name, pin]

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

  // A personal lock from a version before 0.2.0 lists the routes it installed.
  // Each one stays in the lock while its copy exists and no install record of
  // this machine covers its host route, so skill remove still finds the copy.
  #legacyRoutes(
    { lockRoutes = {} }: StateWrite,
    name: string,
    records: InstallPath[] | undefined,
  ): InstallPath[] {
    const routes = Object.hasOwn(lockRoutes, name) ? lockRoutes[name]! : []

    return routes
      .filter(
        ({ requested, destination }) =>
          !records?.some((record) => record.requested === requested) &&
          lstatSync(join(this.#root.resolved, destination), {
            throwIfNoEntry: false,
          }),
      )
      .map(({ requested, destination }) => ({ requested, destination }))
  }

  // Adding a skill writes its lock entry before its selection, so a crash
  // between the two never leaves a selection without a pin.
  write(state: StateWrite) {
    this.writePins(state)
    this.#writeSelections(state.selections)
  }

  // Removing a skill writes its selection first. A crash before the lock
  // write leaves a lock entry without a selection, which sync ignores and a
  // rerun of skill remove clears.
  writeRemoval(state: StateWrite, afterSelections?: () => void) {
    this.#writeSelections(state.selections)
    afterSelections?.()
    this.writePins(state)
  }

  #writeSelections(selections: State['selections']) {
    this.#validatePaths()

    const manifest = writePath(
      this.#root,
      this.#manifest,
      this.#scope === 'user',
    )

    writeJson(manifest, 'skills', selections, this.#validatePaths)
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
