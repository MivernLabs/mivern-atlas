import { join, relative, sep } from 'node:path'
import { lineEnding } from './line-endings.ts'
import { windowsSpelling } from './windows-spelling.ts'
import {
  countLineFeeds,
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
import { checkStateReadAccess, readStateBytes } from './state-file.ts'
import { overlapCheck } from './path-overlap.ts'
import { SkillMarkerSearch } from './skill-markers.ts'
import {
  skillInstallsFile,
  skillJournalFolders,
  skillStateFiles,
} from './skill-state-paths.ts'

export const mcpInstallsFile = 'mcp-installs.json'
export const proposalsFolder = 'proposals'

const journalEntries = Object.values(skillJournalFolders).map(
  (name) => `${name}/`,
)

const cacheEntries = ['cache/', 'skill-cache/']
const readableFolders = [...cacheEntries, ...journalEntries]

const machineEntries = [
  ...cacheEntries,
  '.write-lock/',
  '.skill-write-lock/',
  '.atlas-write-*/',
  ...journalEntries,
  skillInstallsFile,
  mcpInstallsFile,
  `${proposalsFolder}/`,
  'scope-installs.json',
]

export function atlasDirectory(root: string): string {
  const directory = join(root, '.atlas')
  const info = checkStateReadAccess(directory, 'directory')

  if (info && !info.isDirectory()) {
    const reason = info.isSymbolicLink() ? ' (found a symlink)' : ''
    throw new UnsafeDestination(
      `Atlas state ${portablePath(directory)} must be a real directory${reason}.`,
    )
  }

  return directory
}

export function validateAtlasState(
  root: string,
  user: boolean,
  originalLink?: string,
): void {
  const directory = atlasDirectory(root)
  const entries = user ? [...stateFiles, ...machineEntries] : machineEntries

  for (const entry of [
    '.gitignore',
    ...entries.filter((name) => !name.includes('*')),
  ]) {
    const path = join(directory, entry.replace(/\/$/, ''))

    // Bun can report a denied read during realpath.
    const kind = entry.endsWith('/') ? 'directory' : 'file'
    const checkRead = kind === 'file' || readableFolders.includes(entry)
    const info = checkRead ? checkStateReadAccess(path, kind) : stat(path)

    // State names cannot alias a rule, another state file, or a host destination.
    if (info?.isSymbolicLink()) {
      throw new UnsafeDestination(
        `Atlas state ${portablePath(path)} uses a symlink. Replace it with its own file or directory before running Atlas.`,
      )
    }

    writePath(root, path, user, { originalLink })
  }
}

export function planStateIgnore(root: string, user: boolean) {
  const path = join(atlasDirectory(root), '.gitignore')
  const current = readStateBytes(path)

  // Atlas's entries are ASCII. Keep the authored bytes when appending them.
  const lines = new Set(current?.toString('latin1').split(/\r?\n/))

  const missing = machineEntries
    .map((entry) => `/${entry}`)
    .filter((line) => !lines.has(line))

  if (missing.length === 0) return

  const newline = lineEnding(current?.toString('latin1'))
  const separator = current?.length && current.at(-1) !== 10 ? newline : ''

  const added = missing.join(newline) + newline

  const next = Buffer.concat([
    current ?? Buffer.alloc(0),
    Buffer.from(separator + added),
  ])

  const beforePublish = (originalLink?: string) => {
    validateAtlasState(root, user, originalLink)
    const latest = readStateBytes(path)

    if (
      current === undefined ? latest !== undefined : !latest?.equals(current)
    ) {
      throw new Error(
        `${portablePath(path)} changed during sync. Rerun the command.`,
      )
    }
  }

  return {
    path,
    current,
    next,
    added,
    linesBefore: current
      ? countLineFeeds(current) + Number(separator !== '')
      : 0,
    beforePublish,
    apply() {
      validateAtlasState(root, user)
      replaceFile(path, next, beforePublish)
    },
  }
}

const stateFiles = ['atlas.json', 'atlas.lock.json', ...skillStateFiles]

const reservedFiles = [
  '.rules',
  '.cursorrules',
  '.clinerules',
  '.github/copilot-instructions.md',
]

export class DestinationOverlap extends UnsafeDestination {
  constructor(
    readonly requested: string,
    readonly destination: string,
    message: string,
  ) {
    super(message)
    this.name = 'DestinationOverlap'
  }
}

export class DestinationPlan {
  readonly #state: string[]
  readonly #paths: string[] = []
  readonly #requested: string[] = []
  readonly #overlaps = overlapCheck()
  readonly #roots: string[]
  // On Windows, each planned path in Windows's own spelling. Other systems,
  // and a recorded staging folder, store undefined.
  readonly #spelled: (string | undefined)[] = []
  #spelledState: string[] | undefined

  constructor(root: string | PathValue) {
    const roots =
      typeof root === 'string'
        ? [root]
        : [...new Set([root.written, root.resolved])]

    this.#roots = roots

    const configured = roots.flatMap((base) => [
      ...stateRoots(base),
      ...stateFiles.map((name) => join(base, '.atlas', name)),
    ])

    this.#state = configured.flatMap((path) => {
      const physical = tryPhysicalPath(path)

      return physical === undefined ? [path] : [path, physical]
    })
  }

  // Plans a path Atlas writes or keeps. On Windows, after the JavaScript
  // checks, it also compares the path with Atlas state and with the other
  // planned paths in Windows's own spelling, which follows junctions to
  // volume GUID paths and folder mounts that the JavaScript realpath does not.
  add(requested: string, destination: string) {
    this.#refusePlainOverlaps(requested, destination)

    const spelled =
      process.platform === 'win32' ? windowsSpelling(destination) : undefined

    if (spelled !== undefined)
      this.#refuseSpelledOverlaps(requested, destination, spelled)

    this.#keep(requested, destination, spelled)
  }

  // Plans the staging folder that a recorded transaction names. Recovery
  // checks the identity and the links on that path itself, and a user may
  // have relinked it into another planned folder or one Atlas cannot search,
  // so it takes only the JavaScript checks.
  addRecordedStaging(requested: string, destination: string) {
    this.#refusePlainOverlaps(requested, destination)
    this.#keep(requested, destination, undefined)
  }

  #refusePlainOverlaps(requested: string, destination: string) {
    const reachesState = this.#state.some(
      (path) =>
        this.#overlaps(path, destination) || this.#overlaps(path, requested),
    )

    if (reachesState) throw stateOverlap(requested, destination)

    if (this.#paths.some((path) => this.#overlaps(path, destination)))
      throw repeatedDestination(requested, destination)
  }

  #refuseSpelledOverlaps(
    requested: string,
    destination: string,
    spelled: string,
  ) {
    if (this.#windowsState().some((path) => this.#overlaps(path, spelled)))
      throw stateOverlap(requested, destination)

    const repeats = this.#spelled.some(
      (path) => path !== undefined && this.#overlaps(path, spelled),
    )

    if (repeats) throw repeatedDestination(requested, destination)
  }

  #keep(requested: string, destination: string, spelled: string | undefined) {
    this.#paths.push(destination)
    this.#requested.push(requested)
    this.#spelled.push(spelled)
  }

  // The state folders and the state files beside them in Windows's own
  // spelling, read once for the plan.
  #windowsState(): string[] {
    this.#spelledState ??= this.#roots
      .flatMap(stateRoots)
      .map((path) => windowsSpelling(path))

    return this.#spelledState
  }

  // Refuses any host file planned so far that equals or nests with a
  // protected path, in either direction. Only guidance plans call it. The
  // plan keeps no protected path, so a later plan may still name its own
  // copy. A project destination keeps the root's spelling, so its resolved
  // form is compared too, and on Windows the spelling that add stored. It
  // then refuses a path that lands in a folder holding a skill ownership
  // file, which also covers a copy that another scope installed and this
  // scope never recorded.
  refuse(skillPaths: {
    readonly paths: readonly string[]
    readonly marker: string
    readonly home: readonly string[]
  }) {
    for (const [index, destination] of this.#paths.entries()) {
      const requested = this.#requested[index]!

      // Protected skill paths carry the same Windows spelling.
      const planned = [
        requested,
        destination,
        tryPhysicalPath(destination),
        this.#spelled[index],
      ]

      const reached = skillPaths.paths.find((path) =>
        planned.some(
          (form) => form !== undefined && this.#overlaps(path, form),
        ),
      )

      if (reached === undefined) continue

      throw new DestinationOverlap(
        requested,
        destination,
        `Destination ${portablePath(requested)} -> ${portablePath(destination)} overlaps skill path ${portablePath(reached)}. Give the host file its own path outside skill folders.`,
      )
    }

    const markers = new SkillMarkerSearch(skillPaths.marker, skillPaths.home)

    for (const [index, destination] of this.#paths.entries()) {
      const copy = markers.copyAt(destination)

      if (copy === undefined) continue

      const requested = this.#requested[index]!

      throw new DestinationOverlap(
        requested,
        destination,
        `Destination ${portablePath(requested)} -> ${portablePath(destination)} lies in skill copy ${portablePath(copy)}, which holds ${skillPaths.marker}. Give the host file its own path outside skill folders. If Atlas did not install that folder, delete ${portablePath(join(copy, skillPaths.marker))}.`,
      )
    }
  }
}

// The state folder and the state files beside it. A spelling of the folder
// covers the files inside it.
function stateRoots(base: string): string[] {
  return [join(base, '.atlas'), ...stateFiles.map((name) => join(base, name))]
}

function stateOverlap(requested: string, destination: string) {
  return new DestinationOverlap(
    requested,
    destination,
    `Destination ${portablePath(requested)} -> ${portablePath(destination)} overlaps Atlas state. Give the host its own path.`,
  )
}

function repeatedDestination(requested: string, destination: string) {
  return new DestinationOverlap(
    requested,
    destination,
    `Multiple planned destinations overlap at ${portablePath(destination)}. Give each host destination its own path.`,
  )
}

export function hostWritePath(
  root: string | PathValue,
  requested: string,
  user: boolean,
  {
    boundary = root,
    originalLink,
  }: {
    boundary?: string | PathValue | undefined
    originalLink?: string | undefined
  } = {},
): string {
  const destination = writePath(boundary, requested, user, { originalLink })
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
