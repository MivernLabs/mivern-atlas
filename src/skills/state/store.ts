import { join, dirname } from 'node:path'
import { mkdirSync, lstatSync } from 'node:fs'
import {
  portablePath,
  readStateText,
  replaceFile,
  type PathValue,
  atlasDirectory,
  writePath,
  validateAtlasState,
  takeLock,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  type ReadSkillPaths,
  readProtectedSkillPaths,
} from '../protected-paths.ts'
import { statOptionalSkillPath } from '../link-limits.ts'
import {
  type SkillScope,
  type State,
  selection,
  type SkillPin,
  pin,
  type InstallPath,
  installPath,
  type Skill,
  type SkillSelection,
} from './records.ts'
import { encodeBundle, writeBundle, readBundle } from './bundle-cache.ts'
import { invalidSkillStateJson, readMap } from './state-map.ts'
import { skillStateLabel } from './label.ts'
import { mergeInstallRoutes } from './install-routes.ts'

// What a write saves. pins[name].paths gives the project lock its routes, and
// installs gives this machine's install records.
export type StateWrite = Pick<
  State,
  'selections' | 'pins' | 'installs' | 'lockRoutes'
>

function stateJson(key: string, items: Record<string, unknown>): string {
  const sorted = Object.fromEntries(
    Object.keys(items)
      .sort()
      .map((name) => [name, items[name]]),
  )

  return JSON.stringify({ schema: 1, [key]: sorted }, null, 2) + '\n'
}

function writeJson(
  path: string,
  { label, key }: { label: string; key: string },
  items: Record<string, unknown>,
  beforeRename: () => void,
) {
  const next = stateJson(key, items)

  const current = readStateText(
    path,
    (cause) => invalidSkillStateJson(label, cause),
    label,
  )

  if (current !== next) replaceFile(path, next, beforeRename)
}

export function skillWriteLockMessage(lockLabel: string): string {
  return `Atlas has a skill write lock. If the install was interrupted, confirm no Atlas process is writing before removing ${lockLabel}.`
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

    const selections = readMap(
      manifest,
      {
        label: skillStateLabel(this.#root, this.#scope, manifest),
        key: 'skills',
      },
      selection,
    )

    const pins = this.#readPins(lock)

    const routes = readMap(
      this.#routes,
      {
        label: skillStateLabel(this.#root, this.#scope, this.#routes),
        key: 'skills',
      },
      (value): value is InstallPath[] =>
        Array.isArray(value) && value.every(installPath),
    )

    const { lockRoutes, legacyRoutes, foreignRoutes } = mergeInstallRoutes(
      this.#root,
      this.#scope === 'user',
      pins,
      routes,
    )

    return {
      selections,
      pins,
      installs: routes,
      lockRoutes,
      legacyRoutes,
      foreignRoutes,
    }
  }

  #readPins(lock: string): Record<string, SkillPin> {
    return readMap(
      lock,
      { label: skillStateLabel(this.#root, this.#scope, lock), key: 'skills' },
      (value): value is SkillPin => pin(value, this.#scope === 'user'),
    )
  }

  // Keep the portable routes on disk. read() combines those with local
  // receipts for planning, which must not be written into the portable lock.
  planRevisions(
    revisions: ReadonlyMap<string, string>,
  ): { path: string; text: string } | undefined {
    if (revisions.size === 0) return undefined

    this.#validatePaths()
    const lock = writePath(this.#root, this.#lock, this.#scope === 'user')
    const pins = this.#readPins(lock)

    for (const [name, revision] of revisions) {
      const locked = pins[name]

      if (!Object.hasOwn(pins, name) || locked === undefined)
        throw new Error(
          `Missing lock for skill "${name}". Rerun atlas source update.`,
        )

      pins[name] = { ...locked, revision }
    }

    return { path: lock, text: stateJson('skills', pins) }
  }

  #validatePaths = () => {
    validateAtlasState(this.#root.resolved, this.#scope === 'user')
  }

  get #routes() {
    return join(this.#directory, 'skill-installs.json')
  }

  get manifest() {
    return this.#manifest
  }

  get lock() {
    return this.#lock
  }

  get writeLock() {
    return join(this.#directory, '.skill-write-lock')
  }

  // The action may read the skill paths that guidance must not reach. They
  // stay true while the action holds the lock. flags are the command's scope
  // flags, which the steps of recovery's messages repeat.
  async withWrite<T>(
    flags: string | undefined,
    warned: Set<string>,
    action: (skillPaths: ReadSkillPaths) => T | Promise<T>,
  ): Promise<T> {
    this.#validatePaths()
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 })

    const held = takeLock(
      this.writeLock,
      () =>
        new Error(
          skillWriteLockMessage(
            skillStateLabel(this.#root, this.#scope, this.writeLock),
          ),
        ),
      warned,
    )

    try {
      return await action(() =>
        readProtectedSkillPaths(this.#root, { scope: this.#scope, flags }),
      )
    } finally {
      if (lstatSync(this.#directory, { throwIfNoEntry: false })?.isDirectory())
        held.release()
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
      writeJson(
        this.#routes,
        {
          label: skillStateLabel(this.#root, this.#scope, this.#routes),
          key: 'skills',
        },
        local,
        this.#validatePaths,
      )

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

    writeJson(
      lock,
      { label: skillStateLabel(this.#root, this.#scope, lock), key: 'skills' },
      portable,
      this.#validatePaths,
    )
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
          statOptionalSkillPath(join(this.#root.resolved, destination)) !==
            undefined,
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

    writeJson(
      manifest,
      {
        label: skillStateLabel(this.#root, this.#scope, manifest),
        key: 'skills',
      },
      selections,
      this.#validatePaths,
    )
  }

  encode(skill: Skill, sha256: string, selection: SkillSelection) {
    return encodeBundle(skill, sha256, selection)
  }

  cache(pin: SkillPin, text: string) {
    this.#validatePaths()
    writeBundle(this.#cache, pin, text)
  }

  cached(pin: SkillPin): Skill | undefined {
    return readBundle(this.#cache, pin)
  }
}
