import { join, relative, sep } from 'node:path'
import { windowsSpelling } from './windows-spelling.ts'
import {
  readBytes,
  replaceFile,
  stat,
  UnsafeDestination,
  writePath,
} from './writes.ts'
import {
  portablePath,
  inside,
  tryPhysicalPath,
  type PathValue,
} from './paths.ts'
import { overlapCheck } from './path-overlap.ts'
import { SkillMarkerSearch } from './skill-markers.ts'

const machineEntries = [
  'cache/',
  'skill-cache/',
  '.write-lock/',
  '.skill-write-lock/',
  '.atlas-write-*/',
  'skill-transactions/',
  'skill-removals/',
  'skill-installs.json',
  'scope-installs.json',
]

export function atlasDirectory(root: string): string {
  const directory = join(root, '.atlas')
  const info = stat(directory)

  if (info && !info.isDirectory()) {
    const reason = info.isSymbolicLink() ? ' (found a symlink)' : ''
    throw new UnsafeDestination(
      `Atlas state ${portablePath(directory)} must be a real directory${reason}.`,
    )
  }

  return directory
}

export function validateAtlasState(root: string, user: boolean): void {
  const directory = atlasDirectory(root)
  const entries = user ? [...stateFiles, ...machineEntries] : machineEntries

  for (const entry of [
    '.gitignore',
    ...entries.filter((name) => !name.includes('*')),
  ]) {
    const path = join(directory, entry.replace(/\/$/, ''))

    // State names cannot alias a rule, another state file, or a host destination.
    if (stat(path)?.isSymbolicLink()) {
      throw new UnsafeDestination(
        `Atlas state ${portablePath(path)} uses a symlink. Replace it with its own file or directory before running Atlas.`,
      )
    }

    writePath(root, path, user)
  }
}

export function planStateIgnore(root: string, user: boolean) {
  const path = join(atlasDirectory(root), '.gitignore')
  const current = readBytes(path)
  const lines = new Set(current?.toString('utf8').split(/\r?\n/))

  const missing = machineEntries
    .map((entry) => `/${entry}`)
    .filter((line) => !lines.has(line))

  if (missing.length === 0) return

  const separator = current?.length && current.at(-1) !== 10 ? '\n' : ''

  const next = Buffer.concat([
    current ?? Buffer.alloc(0),
    Buffer.from(separator + missing.join('\n') + '\n'),
  ])

  return () => {
    validateAtlasState(root, user)

    replaceFile(path, next, () => {
      validateAtlasState(root, user)
      const latest = readBytes(path)

      if (
        current === undefined ? latest !== undefined : !latest?.equals(current)
      ) {
        throw new Error(
          `${portablePath(path)} changed during sync. Rerun the command.`,
        )
      }
    })
  }
}

const stateFiles = [
  'atlas.json',
  'atlas.lock.json',
  'atlas.skills.json',
  'atlas.skills.lock.json',
]

const reservedFiles = [
  '.rules',
  '.cursorrules',
  '.clinerules',
  '.github/copilot-instructions.md',
]

export class DestinationPlan {
  readonly #state: string[]
  readonly #paths: string[] = []
  readonly #requested: string[] = []
  readonly #overlaps = overlapCheck()
  // The state folders and the state files outside them. A spelling of a
  // folder covers the files inside it.
  readonly #stateRoots: string[]

  constructor(root: string | PathValue) {
    const roots =
      typeof root === 'string'
        ? [root]
        : [...new Set([root.written, root.resolved])]

    this.#stateRoots = roots.flatMap((base) => [
      join(base, '.atlas'),
      ...stateFiles.map((name) => join(base, name)),
    ])

    const configured = roots.flatMap((base) => {
      const atlas = join(base, '.atlas')

      return [
        atlas,
        ...[base, atlas].flatMap((folder) =>
          stateFiles.map((name) => join(folder, name)),
        ),
      ]
    })

    this.#state = configured.flatMap((path) => {
      const physical = tryPhysicalPath(path)

      return physical === undefined ? [path] : [path, physical]
    })
  }

  add(requested: string, destination: string) {
    if (
      this.#state.some(
        (path) =>
          this.#overlaps(path, destination) || this.#overlaps(path, requested),
      )
    ) {
      throw stateOverlap(requested, destination)
    }

    if (this.#paths.some((path) => this.#overlaps(path, destination)))
      throw repeatedDestination(destination)

    this.#paths.push(destination)
    this.#requested.push(requested)
  }

  // Refuses what add cannot see in a host file plan, so only guidance plans
  // call it. On Windows it first compares each planned path with Atlas state
  // and with the other planned paths in Windows's own spelling, which follows
  // junctions to volume GUID paths and folder mounts that the JavaScript
  // realpath does not. Skill plans skip that spelling, because a recorded
  // staging path that a user relinked may lead into another planned folder,
  // and recovery handles such links itself.
  //
  // It then refuses any path planned so far that equals or nests with a
  // protected path, in either direction. The plan keeps no protected path, so
  // a later plan may still name its own copy. A project destination keeps the
  // root's spelling, so its resolved form is compared too. Last, it refuses a
  // path that lands in a folder holding a skill ownership file, which also
  // covers a copy that another scope installed and this scope never recorded.
  refuse(skillPaths: {
    readonly paths: readonly string[]
    readonly marker: string
    readonly home: readonly string[]
  }) {
    const spelled =
      process.platform === 'win32'
        ? this.#paths.map((path) => windowsSpelling(path))
        : []

    this.#refuseSpelledOverlaps(spelled)

    for (const [index, destination] of this.#paths.entries()) {
      const requested = this.#requested[index]!

      // Protected skill paths carry the same Windows spelling.
      const planned = [
        requested,
        destination,
        tryPhysicalPath(destination),
        spelled[index],
      ]

      const reached = skillPaths.paths.find((path) =>
        planned.some(
          (form) => form !== undefined && this.#overlaps(path, form),
        ),
      )

      if (reached === undefined) continue

      throw new UnsafeDestination(
        `Destination ${portablePath(requested)} -> ${portablePath(destination)} overlaps skill path ${portablePath(reached)}. Give the host file its own path outside skill folders.`,
      )
    }

    const markers = new SkillMarkerSearch(skillPaths.marker, skillPaths.home)

    for (const [index, destination] of this.#paths.entries()) {
      const copy = markers.copyAt(destination)

      if (copy === undefined) continue

      const requested = this.#requested[index]!

      throw new UnsafeDestination(
        `Destination ${portablePath(requested)} -> ${portablePath(destination)} lies in skill copy ${portablePath(copy)}, which holds ${skillPaths.marker}. Give the host file its own path outside skill folders. If Atlas did not install that folder, delete ${portablePath(join(copy, skillPaths.marker))}.`,
      )
    }
  }

  // Other systems pass no spellings, so nothing is refused there.
  #refuseSpelledOverlaps(spelled: readonly string[]) {
    if (spelled.length === 0) return

    const state = this.#stateRoots.map((path) => windowsSpelling(path))

    for (const [index, path] of spelled.entries()) {
      const requested = this.#requested[index]!
      const destination = this.#paths[index]!

      if (state.some((root) => this.#overlaps(root, path)))
        throw stateOverlap(requested, destination)

      const earlier = spelled.slice(0, index)

      if (earlier.some((other) => this.#overlaps(other, path)))
        throw repeatedDestination(destination)
    }
  }
}

function stateOverlap(requested: string, destination: string) {
  return new UnsafeDestination(
    `Destination ${portablePath(requested)} -> ${portablePath(destination)} overlaps Atlas state. Give the host its own path.`,
  )
}

function repeatedDestination(destination: string) {
  return new UnsafeDestination(
    `Multiple planned destinations overlap at ${portablePath(destination)}. Give each host destination its own path.`,
  )
}

export function hostWritePath(
  root: string | PathValue,
  requested: string,
  user: boolean,
  boundary: string | PathValue = root,
): string {
  const destination = writePath(boundary, requested, user)
  // Neither the spelled path nor the resolved one may pass through a reserved folder.
  const paths = [requested, destination]

  const roots =
    typeof root === 'string' ? [root] : [root.written, root.resolved]

  for (const agents of new Set(roots.map((base) => join(base, '.agents')))) {
    if (!user || !stat(agents)?.isSymbolicLink()) continue

    // A linked .agents folder hides its name from the resolved path, so spell that path through it.
    const physical = tryPhysicalPath(agents)

    if (physical !== undefined && inside(physical, destination))
      paths.push(join(agents, relative(physical, destination)))
  }

  for (const path of paths) {
    const parts = path.toLowerCase().split(sep)
    const normalized = parts.join('/')

    const agentMarkdown =
      /\.md$/i.test(path) &&
      parts.some(
        (part, index) => part === '.agents' && parts[index + 1] !== 'skills',
      )

    const reserved = reservedFiles.some(
      (file) =>
        normalized.includes(`/${file}/`) || normalized.endsWith(`/${file}`),
    )

    if (agentMarkdown || reserved) {
      throw new UnsafeDestination(
        `Refusing reserved destination ${portablePath(requested)} -> ${portablePath(destination)}. Choose a path outside reserved host instruction locations and .agents/ outside skills/.`,
      )
    }
  }

  return destination
}
