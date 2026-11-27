import {
  mkdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  createFile,
  fileIdentity,
  readBytes,
  readOptional,
  replaceFile,
  stat,
  writePath,
} from './files.ts'
import {
  anchorPath,
  anchorRoute,
  inside,
  pathValue,
  physicalPath,
  shellWord,
  type PathValue,
} from './paths.ts'
import {
  atlasDirectory,
  DestinationPlan,
  hostWritePath,
  planStateIgnore,
  validateAtlasState,
} from './destinations.ts'
import {
  assertLegacyGuidance,
  codexConfig,
  geminiImport,
  hasClaudeImport,
  hasLegacyLink,
  planGuidance,
  personalRules,
  projectRules,
  removeScopedSection,
  renderGuidance,
  scopeClaudeBridge,
  scopeRules,
  sectionInsertion,
  type GuidanceTarget,
  type SectionInsertion,
} from './guidance.ts'
import {
  activeCodexInstructions,
  allHosts,
  codexHome,
  copilotHome,
  detectHosts,
  ignoredHostHomes,
  userHome,
  userInstruction,
  type Scope,
} from './host-targets.ts'
import { hosts, type RegisteredHost } from './hosts.ts'
import {
  prepareSkillSync,
  skillDiagnostics,
  skillSourceUses,
  skillsUseSource,
  withSkillWriteLock,
} from './skills.ts'
import { generatedAlias, manifestRoutes, planUpgrade } from './upgrade.ts'
import {
  isGithubSubdir,
  isLocalSourcePath,
  isSourceAlias,
  isSplitSource,
  locateDirectPack,
  manifestSchema,
  packRequest,
  parseManifest,
  selectPack,
  storedRoute,
  type Manifest,
  type SplitSource,
  type PackGroups,
  type Pin,
  type Selection,
  type SourceSpec,
} from './manifest.ts'
import { validateScopePath } from './scope-path.ts'
import { resolveGithubCommit } from './github.ts'
import {
  parseLockfile,
  planCachedPackRemoval,
  readCachedPack,
  serializeLockfile,
  writeCachedPack,
  type LockedPack,
  type Lockfile,
} from './lock.ts'

type FileWrite = {
  boundary?: string
  path: string
  destination: string
  file: string
  current: Buffer | undefined
  value: string | Buffer | undefined
  folder?: string
  bridge?: boolean
  removeIdentity?: string
}
type ScopeReceipt = {
  identity: string
  created: boolean
  insertion?: SectionInsertion
}
type ScopeReceipts = Record<string, ScopeReceipt>
type Scaffold = { name: string; path: string; value: string }
type ManifestLocation = { path: string; label: string }
export type Diagnostic = {
  ok: boolean
  file: string
  message: string
  level: 'ok' | 'info' | 'warn' | 'fail'
}

function diagnostic(
  level: Diagnostic['level'],
  file: string,
  message: string,
): Diagnostic {
  return { ok: level !== 'fail', file, message, level }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export class Project {
  readonly #cwd: string
  readonly #beforeGuidanceRename?: (path: string) => void
  readonly #root: string
  readonly #directory: string
  readonly #manifest: string
  readonly #lockfile: string
  readonly #cache: string
  readonly #scope: Scope
  readonly #homeOverride?: string

  constructor(
    root: string,
    scope: Scope = 'project',
    home?: string,
    beforeGuidanceRename?: (path: string) => void,
  ) {
    this.#cwd = resolve(root)
    this.#beforeGuidanceRename = beforeGuidanceRename
    this.#scope = scope
    this.#homeOverride = home
    this.#root = scope === 'user' ? userHome(home) : this.#cwd
    this.#directory = join(this.#root, '.atlas')
    const config = scope === 'user' ? this.#directory : this.#root
    this.#manifest = join(config, 'atlas.json')
    this.#lockfile = join(config, 'atlas.lock.json')
    this.#cache = join(this.#directory, 'cache')
  }

  #label(path: string) {
    const label = relative(this.#root, path)
    if (this.#scope === 'project') return label
    return isAbsolute(label) || label === '..' || label.startsWith(`..${sep}`)
      ? path
      : `~/${label.split(sep).join('/')}`
  }

  get #initCommand() {
    return this.#scope === 'user'
      ? 'atlas init --scope user'
      : 'atlas init in the project root'
  }

  get #lockMessage() {
    return `Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove ${this.#label(join(this.#directory, '.write-lock'))}, then rerun your command.`
  }

  #hasDirectory() {
    return stat(atlasDirectory(this.#root)) !== undefined
  }

  #manifestLocation(): ManifestLocation {
    const legacy = join(this.#directory, 'atlas.json')
    if (this.#scope === 'project' && stat(legacy)) {
      if (stat(this.#manifest)) {
        throw new Error(
          'Both atlas.json and .atlas/atlas.json exist. Reconcile the files and keep the selection in root atlas.json.',
        )
      }
      return { path: legacy, label: '.atlas/atlas.json' }
    }
    return { path: this.#manifest, label: this.#label(this.#manifest) }
  }

  #rawManifest(location: ManifestLocation) {
    const raw = readOptional(this.#destination(location.path))
    if (raw === undefined)
      throw new Error(`Missing ${location.label}. Run ${this.#initCommand}.`)
    return parseManifest(raw, location.label, this.#scope)
  }

  #readManifest(location: ManifestLocation) {
    return manifestRoutes(
      this.#rawManifest(location),
      this.#root,
      this.#scope === 'user',
    )
  }

  // Where a manifest's local sources are read from. Schema 1 reads them from the
  // root as written, as earlier versions did. Schema 2 follows anchorRoute.
  #sourceRoot(manifest: Manifest): string | PathValue {
    return manifest.schema === 1 ? this.#root : pathValue(this.#root)
  }

  #sourceDirectory(manifest: Manifest, source: string) {
    const root = this.#sourceRoot(manifest)
    return typeof root === 'string'
      ? resolve(root, source)
      : anchorPath(root, source)
  }

  // See planUpgrade in upgrade.ts.
  #upgradePlan(location: ManifestLocation) {
    return planUpgrade(
      pathValue(this.#root),
      this.#rawManifest(location),
      this.#readManifest(location),
      () => skillSourceUses(this.#cwd, this.#scope, this.#homeOverride),
    )
  }

  get #scopeFlags() {
    return this.#scope === 'user'
      ? ` --scope user${this.#homeOverride === undefined ? '' : ` --home ${shellWord(this.#homeOverride)}`}`
      : ''
  }

  // A command that writes atlas.json upgrades it to schema 2 in the same write.
  #manifestForWrite(location: ManifestLocation) {
    return this.#upgradePlan(location).manifest
  }

  // Any write that may upgrade atlas.json takes the manifest lock and then the
  // skill lock, the order skill add uses, so a skill cannot start using a source
  // between the upgrade's check and its write.
  #withUpgradeLock<T>(action: () => Promise<T>) {
    return this.#withWriteLock(() => {
      const location = this.#manifestLocation()
      const upgrades =
        stat(location.path) !== undefined &&
        this.#rawManifest(location).schema === 1
      return upgrades
        ? withSkillWriteLock(this.#cwd, this.#scope, this.#homeOverride, action)
        : action()
    })
  }

  #personalSourcePath(path: string) {
    // The working directory is physical while the home keeps its spelling, so relate both forms.
    return storedRoute(anchorRoute(pathValue(this.#root), path))
  }

  #readLock(): Lockfile | undefined {
    const raw = readOptional(this.#destination(this.#lockfile))
    return raw === undefined ? undefined : parseLockfile(raw)
  }

  async #select(
    manifest: Manifest,
    name: string,
    options: { lock?: Lockfile; folder?: string; offline?: boolean } = {},
  ) {
    const { lock, folder, offline } = options
    const pin = (
      folder === undefined ? manifest.packs : manifest.scopes?.[folder]?.packs
    )?.[name]
    if (pin === undefined) throw new Error(`Missing selection for "${name}".`)
    const lockedPacks =
      folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs
    const locked =
      lockedPacks && Object.hasOwn(lockedPacks, name)
        ? lockedPacks[name]
        : undefined
    const current = await selectPack(
      this.#sourceRoot(manifest),
      manifest.sources,
      name,
      pin,
      { locked, cache: this.#cache, offline },
    )
    if (
      locked?.version === current.lock.version &&
      locked.source === current.lock.source &&
      locked.commit === current.lock.commit &&
      locked.sha256 !== current.lock.sha256
    ) {
      throw new Error(
        `Checksum for ${name}@${current.lock.version} differs from atlas.lock.json${folder === undefined ? '' : ` for scope ${folder}`}. Restore the locked content.`,
      )
    }
    return current
  }

  async #resolvePacks(
    manifest: Manifest,
    options: {
      lock?: Lockfile
      offline?: boolean
      folder?: string
      override?: Selection
    },
  ) {
    const { folder, override } = options
    const packs =
      folder === undefined ? manifest.packs : manifest.scopes![folder]!.packs
    const result: [string, Selection][] = []
    for (const name of Object.keys(packs)) {
      result.push([
        name,
        override?.pack.name === name
          ? override
          : await this.#select(manifest, name, options),
      ])
    }
    return Object.fromEntries(result)
  }

  async #resolve(
    manifest: Manifest,
    lock: Lockfile | undefined,
    options: {
      offline?: boolean
      override?: Selection
      folder?: string
    } = {},
  ): Promise<PackGroups<Selection>> {
    const { offline, override, folder } = options
    const packs = await this.#resolvePacks(manifest, {
      lock,
      offline,
      override: folder === undefined ? override : undefined,
    })
    const scopes: NonNullable<PackGroups<Selection>['scopes']> =
      Object.create(null)
    for (const path of Object.keys(manifest.scopes ?? {})) {
      scopes[path] = {
        packs: await this.#resolvePacks(manifest, {
          lock,
          offline,
          folder: path,
          override: folder === path ? override : undefined,
        }),
      }
    }
    return { packs, scopes }
  }

  #scopeDirectory(folder: string) {
    const directory = this.#destination(join(this.#root, folder))
    if (!stat(directory)?.isDirectory())
      throw new Error(
        `Scope directory "${folder}" does not exist or is not a directory. Create it or run atlas scope remove "${folder}".`,
      )
    return directory
  }

  #scopeTarget(
    folder: string,
    packs: Record<string, Selection> | undefined,
    nestedScopes?: string[],
  ): GuidanceTarget {
    const directory = this.#scopeDirectory(folder)
    const path = join(directory, 'AGENTS.md')
    return {
      path,
      file: this.#label(path),
      folder,
      section: packs
        ? renderGuidance(this.#root, packs, 'project', { folder, nestedScopes })
        : '',
    }
  }

  #validateState = () => {
    validateAtlasState(this.#root, this.#scope === 'user')
  }

  async #withWriteLock<T>(action: () => Promise<T>): Promise<T> {
    this.#validateState()
    if (!this.#hasDirectory()) {
      throw new Error(`Missing .atlas directory. Run ${this.#initCommand}.`)
    }
    const lock = join(this.#destination(this.#directory), '.write-lock')
    try {
      mkdirSync(lock)
    } catch (error) {
      if (stat(lock)) throw new Error(this.#lockMessage)
      throw error
    }
    const identity = fileIdentity(lock)
    try {
      return await action()
    } finally {
      if (
        stat(this.#directory)?.isDirectory() &&
        fileIdentity(lock) === identity
      )
        rmdirSync(lock)
    }
  }

  #targetHosts(manifest: Manifest) {
    if (this.#scope === 'project') return []
    const ids =
      manifest.hosts ??
      detectHosts(
        this.#root,
        process.env.PATH ?? '',
        this.#cwd,
        this.#homeOverride,
      )
    return (hosts as readonly RegisteredHost[]).filter(({ id }) =>
      ids.includes(id),
    )
  }

  #targets(hosts: RegisteredHost[], section: string): GuidanceTarget[] {
    if (this.#scope === 'project')
      return [
        { path: join(this.#root, 'AGENTS.md'), file: 'AGENTS.md', section },
      ]
    const targets: GuidanceTarget[] = []
    for (const host of hosts) {
      const path = userInstruction(host, this.#root, this.#homeOverride)
      if (!path) continue
      const boundary =
        host.id === 'codex'
          ? this.#overrideBoundary('codex')
          : host.id === 'copilot'
            ? this.#overrideBoundary('copilot')
            : undefined
      targets.push({
        path,
        file: this.#label(path),
        section: host.id === 'gemini' ? geminiImport : section,
        whole: host.id === 'cline',
        boundary,
      })
      if (host.id === 'gemini') {
        const shared = join(this.#root, '.gemini', 'AGENTS.md')
        targets.push({ path: shared, file: this.#label(shared), section })
      }
    }
    // Gemini imports the same file that Antigravity reads directly.
    return [...new Map(targets.map((target) => [target.path, target])).values()]
  }

  #codexPath(hosts: RegisteredHost[]) {
    if (hosts.some(({ id }) => id === 'codex')) {
      return join(codexHome(this.#root, this.#homeOverride), 'config.toml')
    }
  }

  #legacyGuidance() {
    if (this.#scope === 'user') return undefined
    const path = join(this.#directory, 'AGENTS.md')
    const current = readBytes(path)
    if (current === undefined) return undefined
    assertLegacyGuidance(current.toString('utf8'))
    return { path, current }
  }

  #destination(path: string) {
    return writePath(this.#root, path, this.#scope === 'user')
  }

  #overrideBoundary(host: 'codex' | 'copilot') {
    const home =
      host === 'codex'
        ? codexHome(this.#root, this.#homeOverride)
        : copilotHome(this.#root, this.#homeOverride)
    return inside(this.#root, home) ||
      inside(pathValue(this.#root).resolved, home)
      ? undefined
      : home
  }

  #hostDestination(path: string, boundary?: string) {
    return hostWritePath(this.#root, path, this.#scope === 'user', boundary)
  }

  #writePlan(
    location: ManifestLocation,
    manifest: Manifest,
    resolved: PackGroups<Selection>,
    options: {
      writeManifest?: boolean
      dryRun?: boolean
      scaffold?: Scaffold
      bridge?: Scaffold
      destinations?: DestinationPlan
      removeFolder?: string
      retiredPack?: LockedPack
    } = {},
  ) {
    const {
      writeManifest,
      dryRun,
      scaffold,
      bridge,
      removeFolder,
      destinations = new DestinationPlan(this.#root),
    } = options
    this.#validateState()
    const stateIgnore = planStateIgnore(this.#root, this.#scope === 'user')
    const legacy = this.#legacyGuidance()
    const folders = Object.keys(resolved.scopes ?? {})
    const section = renderGuidance(this.#root, resolved.packs, this.#scope, {
      scaffold,
      folders,
    })
    const hosts = this.#targetHosts(manifest)
    const messages = this.#unsupported(hosts)
    const writes: FileWrite[] = []
    if (bridge)
      destinations.add(bridge.path, this.#hostDestination(bridge.path))

    const knownScopes =
      removeFolder === undefined ? folders : [...folders, removeFolder]
    const receiptsPath = knownScopes.length
      ? this.#destination(join(this.#directory, 'scope-installs.json'))
      : undefined
    const receipts = readScopeReceipts(receiptsPath)
    const scopedTargets = folders.map((folder) =>
      this.#scopeTarget(folder, resolved.scopes![folder]!.packs, knownScopes),
    )
    for (const target of [...this.#targets(hosts, section), ...scopedTargets]) {
      const destination = this.#hostDestination(target.path, target.boundary)
      destinations.add(target.path, destination)
      const current = readBytes(destination)
      const value = planGuidance(
        target,
        current,
        this.#scope,
        target.folder === undefined && legacy !== undefined,
      )
      const route =
        destination === target.path
          ? target.file
          : `${target.path} -> ${destination}`
      if (value !== undefined) {
        writes.push({
          path: target.path,
          destination,
          file: target.file,
          current,
          value,
          folder: target.folder,
          boundary: target.boundary,
        })
      }
      if (
        this.#scope === 'user' &&
        (value !== undefined || destination !== target.path)
      ) {
        messages.push(
          value === undefined
            ? `Current: ${route}`
            : `${dryRun ? 'Would write' : 'Wrote'} ${route}.`,
        )
      }
    }

    for (const folder of folders) {
      const directory = join(this.#root, folder)
      if (this.#claudeFiles(directory).length > 0) continue
      this.#hostDestination(join(directory, '.claude', 'CLAUDE.md'))
      const path = join(directory, 'CLAUDE.md')
      const destination = this.#hostDestination(path)
      const file = this.#label(path)
      destinations.add(path, destination)
      writes.push({
        path,
        destination,
        file,
        folder,
        value: scopeClaudeBridge,
        current: undefined,
        bridge: true,
      })
      messages.push(`${dryRun ? 'Would create' : 'Created'} ${file}.`)
    }

    if (removeFolder !== undefined)
      this.#planScopeRemoval(
        removeFolder,
        knownScopes,
        receipts,
        destinations,
        writes,
        messages,
      )

    const configPath = this.#codexPath(hosts)
    if (configPath !== undefined) {
      const boundary = this.#overrideBoundary('codex')
      const destination = this.#hostDestination(configPath, boundary)
      destinations.add(configPath, destination)
      const file = this.#label(configPath)
      const current = readBytes(destination)
      const config = codexConfig(current, file)
      const route =
        destination === configPath ? file : `${configPath} -> ${destination}`
      if (config.replacement !== undefined) {
        messages.push(
          `${dryRun ? 'Would set' : 'Set'} project_doc_max_bytes = 65536 in ${route}.`,
        )
        writes.push({
          path: configPath,
          destination,
          file,
          current,
          value: config.replacement,
          boundary,
        })
      } else if (destination !== configPath) {
        messages.push(`Current: ${route}`)
      }
    }

    const lockPath = this.#destination(this.#lockfile)
    const nextPins = lockSelections(resolved)
    const nextLock = serializeLockfile(nextPins)
    const packGroups = [
      nextPins.packs,
      ...Object.values(nextPins.scopes ?? {}).map(({ packs }) => packs),
    ]
    const retired = options.retiredPack
    const retireCache =
      retired &&
      retired.source !== 'atlas' &&
      !packGroups.some((packs) =>
        Object.values(packs).some(({ sha256 }) => sha256 === retired.sha256),
      )
    const removeCached = retireCache
      ? planCachedPackRemoval(this.#cache, retired)
      : undefined
    const lockChanged = readOptional(lockPath) !== nextLock
    const manifestPath = this.#destination(location.path)
    if (manifestPath === lockPath)
      throw new Error(
        `The manifest and guidance lock resolve to the same file at ${manifestPath}.`,
      )
    const serialized = JSON.stringify(manifest, null, 2) + '\n'
    const currentManifest = readOptional(manifestPath)
    const onDisk =
      currentManifest === undefined
        ? undefined
        : parseManifest(currentManifest, location.label, this.#scope)
    const legacyPersonalPaths =
      this.#scope === 'user' &&
      onDisk !== undefined &&
      hasAbsoluteSources(onDisk)
    // An upgraded manifest is written with the lock, so both name the same routes.
    const upgraded = onDisk?.schema === 1 && manifest.schema === manifestSchema
    const manifestChanged =
      (writeManifest || legacyPersonalPaths || upgraded) &&
      currentManifest !== serialized
    if (legacy)
      messages.push(
        dryRun
          ? 'Would move guidance from .atlas/AGENTS.md into AGENTS.md.'
          : 'Guidance moved from .atlas/AGENTS.md into AGENTS.md.',
      )

    const sourced = [
      resolved.packs,
      ...Object.values(resolved.scopes ?? {}).map(({ packs }) => packs),
    ]
      .flatMap((packs) => Object.values(packs))
      .filter((selection) => selection.lock.source !== 'atlas')
    if (sourced.length > 0) {
      this.#destination(this.#cache)
      const entry = stat(this.#cache)
      if (entry && !entry.isDirectory())
        throw new Error('.atlas/cache must be a real directory.')
      readBytes(this.#destination(join(this.#cache, '.gitignore')))
      for (const selection of sourced)
        readCachedPack(this.#cache, selection.lock)
    }

    return {
      changed:
        stateIgnore !== undefined ||
        writes.length > 0 ||
        lockChanged ||
        manifestChanged ||
        legacy !== undefined,
      messages,
      writes,
      apply: (beforeRename?: (path: string) => void) => {
        this.#validateState()
        stateIgnore?.()
        const written: string[] = []
        for (const {
          path,
          destination,
          file,
          current,
          value,
          boundary,
          folder,
          bridge,
          removeIdentity,
        } of writes) {
          const checkCurrent = () => {
            let unchanged = false
            try {
              const directory =
                folder === undefined ? undefined : this.#scopeDirectory(folder)
              let hasBridge = false
              if (bridge && directory) {
                this.#hostDestination(join(directory, '.claude', 'CLAUDE.md'))
                hasBridge = this.#claudeFiles(directory).length > 0
              }
              if (
                !hasBridge &&
                this.#hostDestination(path, boundary) === destination
              ) {
                const latest = readBytes(destination)
                unchanged =
                  current === undefined
                    ? latest === undefined
                    : latest !== undefined && current.equals(latest)
              }
            } catch (error) {
              throw new Error(raceMessage(file, written), { cause: error })
            }
            if (!unchanged) throw new Error(raceMessage(file, written))
          }
          checkCurrent()
          const prior = receipts[file]
          const identity =
            folder === undefined ? undefined : fileIdentity(destination)
          if (removeIdentity !== undefined && removeIdentity !== identity)
            throw new Error(raceMessage(file, written))
          const recorded =
            prior && prior.identity === identity ? prior : undefined
          const beforePublish = () => {
            beforeRename?.(path)
            this.#validateState()
            checkCurrent()
            if (folder !== undefined && fileIdentity(destination) !== identity)
              throw new Error(raceMessage(file, written))
          }
          if (value === undefined) {
            beforePublish()
            rmSync(destination)
          } else if (bridge) {
            beforePublish()
            if (!createFile(destination, value))
              throw new Error(raceMessage(file, written))
          } else {
            replaceFile(destination, value, beforePublish)
          }
          if (
            folder !== undefined &&
            folder !== removeFolder &&
            value !== undefined
          ) {
            const insertion = bridge
              ? undefined
              : sectionInsertion(current, Buffer.from(value), file, folder)
            if (recorded || insertion || bridge) {
              receipts[file] = {
                identity: fileIdentity(destination)!,
                created: insertion
                  ? current === undefined
                  : (recorded?.created ?? current === undefined),
                insertion: insertion ?? recorded?.insertion,
              }
              replaceFile(
                this.#destination(receiptsPath!),
                JSON.stringify(receipts, null, 2) + '\n',
                this.#validateState,
              )
            }
          }
          written.push(file)
        }
        if (legacy) {
          const { path, current } = legacy
          if (!readBytes(this.#destination(path))?.equals(current)) {
            throw new Error(raceMessage(this.#label(path), written))
          }
          rmSync(path)
        }
        if (sourced.length > 0) {
          mkdirSync(this.#cache, { recursive: true, mode: 0o700 })
          const ignore = join(this.#cache, '.gitignore')
          if (!stat(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' })
          for (const selection of sourced)
            writeCachedPack(
              this.#cache,
              selection.lock,
              selection.pack.markdown,
            )
        }
        this.#validateState()
        if (
          this.#destination(location.path) !== manifestPath ||
          this.#destination(this.#lockfile) !== lockPath
        ) {
          throw new Error(
            'Atlas state paths changed during sync. Rerun the command.',
          )
        }
        removeCached?.()
        if (manifestChanged)
          replaceFile(manifestPath, serialized, this.#validateState)
        if (lockChanged) replaceFile(lockPath, nextLock, this.#validateState)
        if (
          removeFolder !== undefined &&
          ['AGENTS.md', 'CLAUDE.md'].some((file) =>
            Object.hasOwn(receipts, `${removeFolder}/${file}`),
          )
        ) {
          delete receipts[`${removeFolder}/AGENTS.md`]
          delete receipts[`${removeFolder}/CLAUDE.md`]
          replaceFile(
            this.#destination(receiptsPath!),
            JSON.stringify(receipts, null, 2) + '\n',
            this.#validateState,
          )
        }
      },
    }
  }

  #write(
    location: ManifestLocation,
    manifest: Manifest,
    resolved: PackGroups<Selection>,
    writeManifest: boolean,
  ) {
    const plan = this.#writePlan(location, manifest, resolved, {
      writeManifest,
    })
    plan.apply(this.#beforeGuidanceRename)
    return plan
  }

  #unsupported(selected: RegisteredHost[]) {
    const ignored =
      this.#scope === 'user' ? this.#ignoredHostHomes(selected) : []
    return [
      ...ignored,
      ...selected
        .filter((host) => !host.userInstruction)
        .map((host) => `${host.name}: unsupported, skipped.`),
    ]
  }

  #ignoredHostHomes(selected: RegisteredHost[]) {
    return ignoredHostHomes(
      this.#root,
      this.#homeOverride,
      selected.map(({ id }) => id),
    )
  }

  #claudeFiles(base = this.#root) {
    const root = join(base, 'CLAUDE.md')
    const directory = join(base, '.claude')
    const nested = join(directory, 'CLAUDE.md')
    return [
      ...(stat(root) ? [root] : []),
      ...(stat(directory)?.isDirectory() && stat(nested) ? [nested] : []),
    ]
  }

  async init() {
    const prepare = async () => {
      const location = this.#manifestLocation()
      const hasManifest = stat(location.path) !== undefined
      const packs: Manifest['packs'] =
        this.#scope === 'user' || hasManifest
          ? {}
          : {
              core: (await selectPack(this.#root, undefined, 'core')).pack
                .version,
            }
      const manifest: Manifest = hasManifest
        ? this.#manifestForWrite(location)
        : { schema: manifestSchema, packs }
      const resolved = await this.#resolve(manifest, this.#readLock())
      const name = this.#scope === 'user' ? 'personal.md' : 'project.md'
      const path = join(this.#directory, 'rules', name)
      const scaffold = stat(path)
        ? undefined
        : {
            name,
            path,
            value: this.#scope === 'user' ? personalRules : projectRules,
          }
      if (scaffold) this.#destination(path)

      let bridge: Scaffold | undefined
      if (this.#scope === 'project' && this.#claudeFiles().length === 0) {
        this.#hostDestination(join(this.#root, '.claude', 'CLAUDE.md'))
        bridge = {
          name: 'CLAUDE.md',
          path: join(this.#root, 'CLAUDE.md'),
          value: '@AGENTS.md\n',
        }
      }
      const options = { writeManifest: !hasManifest }
      const plan = this.#writePlan(location, manifest, resolved, {
        ...options,
        scaffold,
        bridge,
      })
      return { location, manifest, resolved, options, plan, scaffold, bridge }
    }

    if (!this.#hasDirectory()) {
      await prepare()
      this.#validateState()
      mkdirSync(this.#directory, { recursive: true })
    }
    return this.#withUpgradeLock(async () => {
      const { location, manifest, resolved, options, plan, scaffold, bridge } =
        await prepare()
      if (!scaffold && !bridge) {
        plan.apply(this.#beforeGuidanceRename)
        return ['Atlas is initialized.', ...plan.messages].join('\n')
      }

      const firstWrite = plan.writes[0]
      if (firstWrite) this.#beforeGuidanceRename?.(firstWrite.path)
      try {
        this.#validateState()
        if (scaffold)
          createFile(this.#destination(scaffold.path), scaffold.value)
        if (
          bridge &&
          (this.#claudeFiles().length > 0 ||
            !createFile(this.#hostDestination(bridge.path), bridge.value))
        ) {
          const invalid = this.#checkProjectFiles().some(
            ({ file, level }) =>
              level === 'fail' &&
              (file === 'CLAUDE.md' || file === '.claude/CLAUDE.md'),
          )
          if (invalid)
            throw new Error(
              'Claude instructions appeared without an @AGENTS.md import.',
            )
        }
        const replanned = this.#writePlan(location, manifest, resolved, options)
        replanned.apply()
        return ['Atlas is initialized.', ...replanned.messages].join('\n')
      } catch (error) {
        throw new Error(
          `Could not finish initialization. Rerun atlas init. ${errorMessage(error)}`,
          { cause: error },
        )
      }
    })
  }

  sync(offline = false, dryRun = false) {
    return this.#sync({ offline, dryRun })
  }

  async #sync(options: {
    offline?: boolean
    dryRun?: boolean
    remove?: { name: string; folder?: string }
  }) {
    const { offline, dryRun, remove } = options
    this.#validateState()
    const noProfile = () =>
      [
        'No personal guidance profile. Run atlas init --scope user.',
        ...this.#unsupported(this.#targetHosts({ schema: 1, packs: {} })),
      ].join('\n')
    if (this.#scope === 'user' && !this.#hasDirectory() && !remove)
      return noProfile()

    const skills = await prepareSkillSync(
      this.#cwd,
      this.#scope,
      this.#homeOverride,
      offline,
    )
    const operation = async () => {
      const destinations = new DestinationPlan(this.#root)
      const location = this.#manifestLocation()
      let guidance: string
      let applyGuidance: (() => void) | undefined
      if (this.#scope === 'user' && !stat(location.path) && !remove) {
        guidance = noProfile()
        applyGuidance = planStateIgnore(this.#root, true)
      } else {
        // Sync writes atlas.json only to remove a pack or to store absolute personal paths as routes.
        const writes =
          remove !== undefined ||
          (this.#scope === 'user' &&
            hasAbsoluteSources(this.#rawManifest(location)))
        const manifest = writes
          ? this.#manifestForWrite(location)
          : this.#readManifest(location)
        const lock = this.#readLock()
        let status: string
        let retiredPack: LockedPack | undefined
        if (remove) {
          const { name, folder } = remove
          const packs =
            folder === undefined
              ? manifest.packs
              : manifest.scopes?.[folder]?.packs
          const label = folder === undefined ? '' : ` from ${folder}`
          if (!packs || !Object.hasOwn(packs, name))
            throw new Error(`Pack "${name}" is not selected${label}.`)
          delete packs[name]
          const locked =
            folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs
          if (locked && Object.hasOwn(locked, name)) retiredPack = locked[name]
          status = `Removed ${name}${label} and synced guidance.`
        } else {
          status = dryRun
            ? 'Would sync guidance from pinned packs.'
            : 'Synced guidance from pinned packs.'
        }
        const resolved = await this.#resolve(manifest, lock, { offline })
        const plan = this.#writePlan(location, manifest, resolved, {
          dryRun,
          destinations,
          writeManifest: remove !== undefined,
          retiredPack,
        })
        if (!plan.changed) status = 'Guidance is up to date.'
        applyGuidance = () => plan.apply(this.#beforeGuidanceRename)
        guidance = [status, ...plan.messages].join('\n')
      }
      const preparedSkills = skills.validate(destinations)
      if (dryRun)
        return [guidance, skills.preview(preparedSkills)]
          .filter(Boolean)
          .join('\n')
      applyGuidance?.()
      return [guidance, skills.apply(preparedSkills)].filter(Boolean).join('\n')
    }

    return dryRun
      ? operation()
      : this.#withWriteLock(() => skills.withWrite(operation))
  }

  add(request: string, folder?: string) {
    if (folder !== undefined) this.#validateProjectScope(folder)
    return this.#withUpgradeLock(async () => {
      const location = this.#manifestLocation()
      let manifest = this.#manifestForWrite(location)
      const alternative =
        folder === undefined
          ? undefined
          : Object.keys(manifest.scopes ?? {}).find(
              (path) =>
                path !== folder && path.toLowerCase() === folder.toLowerCase(),
            )
      if (alternative !== undefined)
        throw new Error(
          `Scope "${folder}" differs only in case from "${alternative}". Use "${alternative}".`,
        )
      if (folder !== undefined) this.#scopeDirectory(folder)
      const lock = this.#readLock()
      let selection: { name: string; version?: string }
      let duplicate: string | undefined
      if (request.endsWith('.json')) {
        const direct = locateDirectPack(
          pathValue(this.#root),
          request,
          this.#cwd,
        )
        const sources = { ...manifest.sources }
        // The route's hash names the source. An upgrade can leave that name on a
        // source with another route, so hash with a counter until the name is free.
        const alias = generatedAlias(
          direct.path,
          (name) =>
            Object.hasOwn(sources, name) && sources[name] !== direct.path,
        )
        const twin = duplicateSource(
          manifest,
          alias,
          direct.path,
          direct.descriptor.name,
        )
        if (twin !== undefined) {
          // Point at each scope that holds the old selection, which may differ from this one.
          const key = `${twin}/${direct.descriptor.name}`
          const commands = [
            ...(Object.hasOwn(manifest.packs, key) ? [''] : []),
            ...Object.entries(manifest.scopes ?? {})
              .filter(([, { packs }]) => Object.hasOwn(packs, key))
              .map(([folder]) => ` --path ${shellWord(folder)}`),
          ].map((path) => `atlas remove ${key}${path}${this.#scopeFlags}`)
          duplicate =
            `Pack ${direct.descriptor.name} is now selected from both ${twin} and ${alias}, which name the same folder. ` +
            `Run ${commands.join(' and ')} to keep only the new source.`
        }
        sources[alias] = direct.path
        manifest = { ...manifest, sources }
        selection = {
          name: `${alias}/${direct.descriptor.name}`,
          version: direct.descriptor.version,
        }
      } else {
        selection = packRequest(request)
      }
      const { name, version } = selection
      const scopes = manifest.scopes ?? {}
      const packs =
        folder === undefined
          ? manifest.packs
          : Object.hasOwn(scopes, folder)
            ? scopes[folder]!.packs
            : {}
      const existing = Object.hasOwn(packs, name) ? packs[name] : undefined
      const existingVersion =
        typeof existing === 'string' ? existing : existing?.version
      const selected =
        existing !== undefined &&
        (version === undefined || version === existingVersion)
          ? await this.#select(manifest, name, { lock, folder })
          : await selectPack(
              this.#sourceRoot(manifest),
              manifest.sources,
              name,
              undefined,
              { version },
            )
      const nextPacks = { ...packs, [name]: selected.pin }
      const next =
        folder === undefined
          ? { ...manifest, packs: nextPacks }
          : {
              ...manifest,
              scopes: { ...scopes, [folder]: { packs: nextPacks } },
            }
      const resolved = await this.#resolve(next, lock, {
        override: selected,
        folder,
      })
      const { messages } = this.#write(location, next, resolved, true)
      const label = folder === undefined ? '' : ` for ${folder}`
      return [
        `Selected ${name}@${selected.pack.version}${label} and synced guidance.`,
        ...(duplicate ? [duplicate] : []),
        ...messages,
      ].join('\n')
    })
  }

  remove(request: string, folder?: string) {
    if (folder !== undefined) this.#validateProjectScope(folder)
    const { name, version } = packRequest(request)
    if (version !== undefined)
      throw new Error('Remove a pack by name without @version.')
    return this.#sync({ remove: { name, folder } })
  }

  #validateProjectScope(folder?: string) {
    if (this.#scope === 'user')
      throw new Error('Per-path scopes are only supported in projects.')
    if (folder !== undefined) validateScopePath(folder)
  }

  listScopes() {
    this.#validateProjectScope()
    const manifest = this.#readManifest(this.#manifestLocation())
    const scopes = Object.entries(manifest.scopes ?? {})
    if (scopes.length === 0) return 'No per-path scopes configured.'
    return scopes
      .map(([folder, { packs }]) => {
        const selected = Object.entries(packs).map(
          ([name, pin]) =>
            `${name}@${typeof pin === 'string' ? pin : pin.version}`,
        )
        const rules = scopeRules(
          this.#root,
          folder,
          scopes.map(([path]) => path),
        ).map(({ file }) => file)
        return `${folder}\n  Packs: ${selected.join(', ') || 'none'}\n  Rules: ${rules.join(', ') || 'none'}`
      })
      .join('\n')
  }

  removeScope(folder: string) {
    this.#validateProjectScope(folder)
    return this.#withUpgradeLock(async () => {
      const location = this.#manifestLocation()
      const { scopes = {}, ...manifest } = this.#manifestForWrite(location)
      if (!Object.hasOwn(scopes, folder))
        throw new Error(`Unknown scope "${folder}". Run atlas scope list.`)
      delete scopes[folder]
      const next =
        Object.keys(scopes).length > 0 ? { ...manifest, scopes } : manifest
      const resolved = await this.#resolve(next, this.#readLock())
      const plan = this.#writePlan(location, next, resolved, {
        writeManifest: true,
        removeFolder: folder,
      })
      plan.apply(this.#beforeGuidanceRename)
      return [
        `Removed scope ${folder} and synced guidance.`,
        ...plan.messages,
      ].join('\n')
    })
  }

  #planScopeRemoval(
    folder: string,
    knownScopes: string[],
    receipts: ScopeReceipts,
    destinations: DestinationPlan,
    writes: FileWrite[],
    messages: string[],
  ) {
    const directory = this.#destination(join(this.#root, folder))
    this.#hostDestination(join(directory, '.claude/CLAUDE.md'))
    const agents = join(directory, 'AGENTS.md')
    if (stat(directory)?.isDirectory()) {
      const destination = this.#hostDestination(agents)
      const current = readBytes(destination)
      if (current !== undefined) {
        const file = this.#label(agents)
        const receipt = receipts[file]
        const identity = fileIdentity(destination)
        const recorded = receipt?.identity === identity ? receipt : undefined
        const sectionRemoved = removeScopedSection(
          current,
          file,
          folder,
          recorded?.insertion,
        )
        const noCreationRecord =
          !recorded && sectionRemoved.toString('utf8').trim() === ''
        const value =
          recorded?.created && sectionRemoved.length === 0
            ? undefined
            : noCreationRecord
              ? current
              : sectionRemoved
        if (value !== current) {
          destinations.add(agents, destination)
          writes.push({
            path: agents,
            destination,
            file,
            current,
            value,
            folder,
            removeIdentity: value === undefined ? identity : undefined,
          })
        }
        if (noCreationRecord)
          messages.push(`${file}: no creation record on this machine; kept.`)
        else
          messages.push(
            value === undefined
              ? `Deleted ${file}.`
              : `Kept ${file} with authored content.`,
          )
      }
      for (const path of this.#claudeFiles(directory)) {
        const file = this.#label(path)
        const destination = this.#hostDestination(path)
        const current = readBytes(destination)
        const receipt = receipts[file]
        const recorded =
          receipt?.identity === fileIdentity(destination) ? receipt : undefined
        const generated = current?.equals(Buffer.from(scopeClaudeBridge))
        if (recorded?.created && generated) {
          destinations.add(path, destination)
          writes.push({
            path,
            destination,
            file,
            current,
            value: undefined,
            folder,
            removeIdentity: recorded.identity,
          })
          messages.push(`Deleted ${file}.`)
        } else if (generated && !recorded) {
          messages.push(`${file}: no creation record on this machine; kept.`)
        } else {
          messages.push(`Kept ${file} with authored content.`)
        }
      }
    }
    const rules = join('.atlas', 'scopes', folder)
    if (scopeRules(this.#root, folder, knownScopes).length)
      messages.push(`Kept authored rules in ${rules}.`)
  }

  #sourcePortability(
    manifest: Manifest,
    alias: string,
    source: SourceSpec,
  ): string | undefined {
    if (this.#scope !== 'user') return
    if (isSplitSource(source))
      return (
        this.#sourcePortability(manifest, alias, source.guidance) ??
        this.#sourcePortability(manifest, alias, source.skills)
      )
    if (typeof source !== 'string') return
    const path = this.#sourceDirectory(manifest, source)
    // A path that cannot be resolved for another reason than being missing is an error, as before.
    let destination: string
    try {
      destination = physicalPath(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      destination = path
    }
    if (!inside(pathValue(this.#directory).resolved, destination)) {
      return `Source "${alias}" resolves outside ~/.atlas. This profile is not portable with this source.`
    }
  }

  addSource(alias: string, target: string, ref?: string, path?: string) {
    return this.#withUpgradeLock(async () => {
      if (!isSourceAlias(alias))
        throw new Error(
          'Source aliases use lowercase letters, digits and hyphens.',
        )
      const location = this.#manifestLocation()
      const manifest = this.#manifestForWrite(location)
      const existing =
        manifest.sources && Object.hasOwn(manifest.sources, alias)
          ? manifest.sources[alias]
          : undefined
      // A split source can take a new folder. Its skills keep their folder while any skill uses it.
      if (existing !== undefined && !isSplitSource(existing)) {
        throw new Error(`Source "${alias}" already exists in atlas.json.`)
      }
      const skillsKeep =
        isSplitSource(existing) &&
        skillsUseSource(
          this.#cwd,
          this.#scope,
          this.#homeOverride,
          alias,
          existing.skills,
        )
      let source: SourceSpec
      if (
        ref !== undefined ||
        path !== undefined ||
        target.startsWith('https://')
      ) {
        if (!ref)
          throw new Error('Pass --ref with a GitHub commit, tag or branch.')
        if (path !== undefined && !isGithubSubdir(path))
          throw new Error('--path must be a repository-relative directory.')
        const commit = await resolveGithubCommit({ repo: target, ref, path })
        source = {
          repo: target
            .replace(/^https:\/\/github\.com\//, '')
            .replace(/\/$/, '')
            .replace(/\.git$/, '')
            .toLowerCase(),
          ref: commit,
          ...(path === undefined ? {} : { path }),
        }
      } else {
        if (
          !isLocalSourcePath(target) &&
          !(
            this.#scope === 'user' &&
            isAbsolute(target) &&
            !/[\x00-\x1f]/.test(target)
          )
        )
          throw new Error(
            'Use a relative local source path or an HTTPS GitHub repository.',
          )
        // User-scope sources resolve from the home directory, so store the path the user typed relative to it.
        source =
          this.#scope === 'user'
            ? this.#personalSourcePath(resolve(this.#cwd, target))
            : target
      }
      if (skillsKeep && typeof source !== 'string')
        throw new Error(
          `Skills use source ${alias}, so give its guidance a local folder.`,
        )
      const stored: SourceSpec = skillsKeep
        ? {
            guidance: source as string,
            skills: (existing as SplitSource).skills,
          }
        : source
      const note = this.#sourcePortability(manifest, alias, stored)
      const next = {
        ...manifest,
        sources: { ...manifest.sources, [alias]: stored },
      }
      const resolved = await this.#resolve(next, this.#readLock())
      const { messages } = this.#write(location, next, resolved, true)
      const status =
        typeof source === 'string'
          ? `Added source ${alias}.`
          : `Added source ${alias} at commit ${source.ref}.`
      const folder =
        typeof source === 'string'
          ? this.#sourceDirectory(next, source)
          : 'its repository'
      const joined =
        existing === undefined
          ? []
          : skillsKeep
            ? [
                `Guidance packs now read source ${alias} from ${folder}. Skills keep reading ${this.#sourceDirectory(next, (existing as SplitSource).skills)}, because skills still use it.`,
              ]
            : [
                `Guidance packs and skills now both read source ${alias} from ${folder}.`,
              ]
      return [status, ...joined, ...(note ? [note] : []), ...messages].join(
        '\n',
      )
    })
  }

  update() {
    return this.#withUpgradeLock(async () => {
      const location = this.#manifestLocation()
      const manifest = this.#manifestForWrite(location)
      const previous = await this.#resolve(manifest, this.#readLock())
      const updates: string[] = []
      const updatePacks = async (
        packs: Record<string, Selection>,
        folder?: string,
      ) => {
        const releases: [string, Selection][] = []
        for (const [name, selected] of Object.entries(packs)) {
          const next = await selectPack(
            this.#sourceRoot(manifest),
            manifest.sources,
            name,
          )
          if (selected.pack.version !== next.pack.version) {
            const label = folder === undefined ? name : `${folder}: ${name}`
            updates.push(
              `${label}: ${selected.pack.version} → ${next.pack.version}`,
            )
          }
          releases.push([
            name,
            next.pack.version === selected.pack.version ? selected : next,
          ])
        }
        return Object.fromEntries(releases)
      }
      const packPins = (
        packs: Record<string, Selection>,
      ): Record<string, Pin> =>
        Object.fromEntries(
          Object.entries(packs).map(([name, { pin }]) => [name, pin]),
        )
      const packs = await updatePacks(previous.packs)
      const scoped = []
      for (const [folder, group] of Object.entries(previous.scopes ?? {})) {
        scoped.push([folder, await updatePacks(group.packs, folder)] as const)
      }
      const scopes =
        manifest.scopes === undefined
          ? undefined
          : Object.fromEntries(
              scoped.map(([folder, packs]) => [
                folder,
                { packs: packPins(packs) },
              ]),
            )
      const resolved = {
        packs,
        scopes: Object.fromEntries(
          scoped.map(([folder, packs]) => [folder, { packs }]),
        ),
      }
      const next = {
        ...manifest,
        packs: packPins(packs),
        ...(scopes === undefined ? {} : { scopes }),
      }
      const { messages } = this.#write(
        location,
        next,
        resolved,
        updates.length > 0,
      )
      const status =
        updates.length > 0
          ? `Updated pack pins:\n${updates.join('\n')}`
          : 'Selected packs are current in the configured sources.'
      return [status, ...messages].join('\n')
    })
  }

  #checkTarget(target: GuidanceTarget, checkSection = true) {
    const diagnostics: Diagnostic[] = []
    try {
      const current = readBytes(
        this.#hostDestination(target.path, target.boundary),
      )
      if (this.#scope === 'project') {
        const bytes = current?.length ?? 0
        if (bytes > 24000)
          diagnostics.push(
            diagnostic(
              'warn',
              target.file,
              `${bytes} bytes exceeds Antigravity's 24,000-byte per-file limit. Antigravity truncates the file.`,
            ),
          )
        if (bytes > 32768)
          diagnostics.push(
            diagnostic(
              'warn',
              target.file,
              `${bytes} bytes exceeds Codex's 32,768-byte default project_doc_max_bytes budget, which also counts nested AGENTS.md files on the current path.`,
            ),
          )
        if (target.folder === undefined && current && hasLegacyLink(current)) {
          diagnostics.push(
            diagnostic(
              'warn',
              target.file,
              'Remove the old link to .atlas/AGENTS.md. Atlas now renders guidance directly in AGENTS.md.',
            ),
          )
        }
      }
      if (checkSection) {
        const drift = planGuidance(target, current, this.#scope) !== undefined
        diagnostics.push(
          drift
            ? diagnostic(
                'fail',
                target.file,
                `Generated guidance is missing or stale. Run atlas sync${this.#scope === 'user' ? ' --scope user' : ''}.`,
              )
            : diagnostic(
                'ok',
                target.file,
                'Generated guidance matches the rules and pins.',
              ),
        )
      }
    } catch (error) {
      diagnostics.push(diagnostic('fail', target.file, errorMessage(error)))
    }
    return diagnostics
  }

  #checkProjectFiles() {
    const diagnostics: Diagnostic[] = []
    const legacy = join(this.#directory, 'AGENTS.md')
    if (stat(this.#directory)?.isDirectory()) {
      try {
        if (this.#legacyGuidance())
          diagnostics.push(
            diagnostic(
              'warn',
              this.#label(legacy),
              'Run atlas sync to move generated guidance into AGENTS.md.',
            ),
          )
      } catch (error) {
        diagnostics.push(
          diagnostic('fail', this.#label(legacy), errorMessage(error)),
        )
      }
    }
    return [...diagnostics, this.#checkClaude(this.#root)]
  }

  #checkClaude(directory: string) {
    const root = directory === this.#root
    const agents = join(directory, 'AGENTS.md')
    const claude = join(directory, 'CLAUDE.md')
    try {
      const files = this.#claudeFiles(directory)
      const bridge = files.find((path) => {
        if (stat(path)?.isSymbolicLink()) {
          return (
            realpathSync(path) === join(realpathSync(directory), 'AGENTS.md')
          )
        }
        return hasClaudeImport(readOptional(path) ?? '', path !== claude)
      })
      return bridge
        ? diagnostic(
            'ok',
            this.#label(bridge),
            `Imports ${root ? 'root AGENTS.md' : this.#label(agents)}.`,
          )
        : diagnostic(
            'fail',
            this.#label(files[0] ?? claude),
            `Add @AGENTS.md to ${root ? 'root CLAUDE.md' : this.#label(claude)}, or @../AGENTS.md to ${this.#label(join(directory, '.claude', 'CLAUDE.md'))}. Without an import, Claude Code reads AGENTS.md only when no CLAUDE.md exists.`,
          )
    } catch (error) {
      return diagnostic('fail', this.#label(claude), errorMessage(error))
    }
  }

  #checkScope(
    folder: string,
    packs: Record<string, Selection> | undefined,
    nestedScopes: string[],
  ) {
    const diagnostics: Diagnostic[] = []
    let target: GuidanceTarget
    try {
      target = this.#scopeTarget(folder, undefined)
    } catch (error) {
      return [diagnostic('fail', folder, errorMessage(error))]
    }
    let checkSection = false
    try {
      target.section = renderGuidance(this.#root, packs ?? {}, 'project', {
        folder,
        nestedScopes,
      })
      checkSection = packs !== undefined
    } catch (error) {
      diagnostics.push(
        diagnostic('fail', `.atlas/scopes/${folder}`, errorMessage(error)),
      )
    }
    diagnostics.push(
      ...this.#checkTarget(target, checkSection),
      this.#checkClaude(join(this.#root, folder)),
    )

    // Codex reads at most one active file at each level of the chain.
    const chain: string[] = []
    let directory = this.#root
    let bytes = 0
    for (const component of ['', ...folder.split('/')]) {
      directory = join(directory, component)
      const path = activeCodexInstructions(directory)
      const entry = readBytes(this.#hostDestination(path))
      if (!entry?.length) continue
      bytes += entry.length
      chain.push(this.#label(path))
    }
    if (bytes > 32768 && chain.length > 0) {
      diagnostics.push(
        diagnostic(
          'warn',
          target.file,
          `Codex guidance chain (${chain.join(' + ')}) is ${bytes} bytes and exceeds the 32,768-byte default budget.`,
        ),
      )
    }
    return diagnostics
  }

  #checkPackOverlap(manifest: Manifest) {
    const diagnostics: Diagnostic[] = []
    const scopes = Object.entries(manifest.scopes ?? {})
    for (const [folder, { packs }] of scopes) {
      for (const name of Object.keys(packs)) {
        if (Object.hasOwn(manifest.packs, name)) {
          diagnostics.push(
            diagnostic(
              'warn',
              folder,
              `Pack ${name} is selected at the root and in scope ${folder}. Root packs already apply everywhere.`,
            ),
          )
        }
        for (const [ancestor, group] of scopes) {
          if (
            folder.toLowerCase().startsWith(ancestor.toLowerCase() + '/') &&
            Object.hasOwn(group.packs, name)
          ) {
            diagnostics.push(
              diagnostic(
                'warn',
                folder,
                `Pack ${name} is selected in nested scopes ${ancestor} and ${folder}.`,
              ),
            )
          }
        }
      }
    }
    return diagnostics
  }

  #checkUserHosts(hosts: RegisteredHost[]) {
    const diagnostics: Diagnostic[] = []
    if (hosts.length === 0)
      diagnostics.push(
        diagnostic(
          'warn',
          this.#label(this.#manifest),
          'No user guidance hosts selected. Run atlas hosts --scope user to inspect detection or set hosts in the manifest.',
        ),
      )
    for (const host of hosts) {
      if (!host.userInstruction)
        diagnostics.push(
          diagnostic(
            'warn',
            host.id,
            `${host.name} is unsupported for user guidance. ${host.notes}`,
          ),
        )
    }
    diagnostics.push(
      ...this.#ignoredHostHomes(hosts).map((message) =>
        diagnostic('warn', 'hosts', message),
      ),
    )
    const path = this.#codexPath(hosts)
    if (path !== undefined) {
      const file = this.#label(path)
      try {
        const config = codexConfig(
          readBytes(
            this.#hostDestination(path, this.#overrideBoundary('codex')),
          ),
          file,
        )
        if (config.invalid)
          diagnostics.push(
            diagnostic(
              'warn',
              file,
              'project_doc_max_bytes must be a nonnegative integer.',
            ),
          )
        else if (config.bytes === undefined)
          diagnostics.push(
            diagnostic(
              'warn',
              file,
              'Run atlas sync --scope user to set project_doc_max_bytes = 65536.',
            ),
          )
        else if (config.bytes < 65536)
          diagnostics.push(
            diagnostic(
              'warn',
              file,
              `project_doc_max_bytes is ${config.bytes}. Increase it to at least 65536 to allow more guidance.`,
            ),
          )
        else
          diagnostics.push(
            diagnostic(
              'ok',
              file,
              'project_doc_max_bytes allows at least 65536 bytes.',
            ),
          )
      } catch (error) {
        diagnostics.push(diagnostic('fail', file, errorMessage(error)))
      }
    }
    return diagnostics
  }

  async doctor(): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = []
    let file = this.#label(this.#directory)
    let selected = this.#scope === 'project' ? allHosts : []
    let projectSection: string | undefined
    try {
      if (this.#scope === 'user')
        selected = this.#targetHosts({ schema: 1, packs: {} }).map(
          ({ id }) => id,
        )
      this.#validateState()
      const writeLock = join(this.#directory, '.write-lock')
      if (stat(writeLock))
        diagnostics.push(
          diagnostic('fail', this.#label(writeLock), this.#lockMessage),
        )
      if (this.#scope === 'user' && !stat(this.#manifest)) {
        diagnostics.push(
          diagnostic(
            'warn',
            this.#label(this.#manifest),
            'No personal guidance profile. Run atlas init --scope user.',
          ),
        )
        const detected = this.#targetHosts({ schema: 1, packs: {} })
        diagnostics.push(
          ...this.#ignoredHostHomes(detected).map((message) =>
            diagnostic('warn', 'hosts', message),
          ),
        )
        return [...diagnostics, ...this.#checkSkills(selected)]
      }
      if (!this.#hasDirectory())
        throw new Error(`Missing .atlas directory. Run ${this.#initCommand}.`)
      file = this.#label(this.#manifest)
      const location = this.#manifestLocation()
      const lockFile = this.#label(this.#lockfile)
      file = lockFile
      let lock: Lockfile | undefined
      let invalidLock = false
      try {
        lock = this.#readLock()
      } catch (error) {
        invalidLock = true
        diagnostics.push(diagnostic('fail', lockFile, errorMessage(error)))
      }
      file = location.label
      const manifest = this.#readManifest(location)
      const hosts = this.#targetHosts(manifest)
      if (this.#scope === 'user') selected = hosts.map(({ id }) => id)
      const scoped: NonNullable<PackGroups<Selection>['scopes']> =
        Object.create(null)
      const folders = Object.keys(manifest.scopes ?? {})
      diagnostics.push(...this.#checkPackOverlap(manifest))
      for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
        const route = guidanceRoute(source)
        if (typeof route !== 'string' || !generated.test(alias)) continue
        for (const name of Object.keys(manifest.packs).filter((pack) =>
          pack.startsWith(`${alias}/`),
        )) {
          const twin = duplicateSource(
            manifest,
            alias,
            route,
            name.slice(alias.length + 1),
          )
          if (twin !== undefined && twin < alias) {
            diagnostics.push(
              diagnostic(
                'warn',
                location.label,
                `Pack ${name.slice(alias.length + 1)} is selected from both ${twin} and ${alias}, which name the same folder. Run atlas remove ${twin}/${name.slice(alias.length + 1)}${this.#scopeFlags} to keep one.`,
              ),
            )
          }
        }
      }
      // A split source stays visible: guidance and skills read different folders.
      for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
        if (!isSplitSource(source)) continue
        diagnostics.push(
          diagnostic(
            'info',
            location.label,
            `Source ${alias} reads guidance packs from ${this.#sourceDirectory(manifest, source.guidance)} and skills from ${this.#sourceDirectory(manifest, source.skills)}.`,
          ),
        )
      }
      for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
        const note = this.#sourcePortability(manifest, alias, source)
        if (note) diagnostics.push(diagnostic('warn', location.label, note))
      }
      for (const folder of folders) {
        let packs: Record<string, Selection> | undefined
        try {
          packs = await this.#resolvePacks(manifest, {
            lock,
            folder,
            offline: true,
          })
          scoped[folder] = { packs }
        } catch (error) {
          diagnostics.push(diagnostic('fail', folder, errorMessage(error)))
        }
        try {
          diagnostics.push(...this.#checkScope(folder, packs, folders))
        } catch (error) {
          diagnostics.push(diagnostic('fail', folder, errorMessage(error)))
        }
      }

      const packs = await this.#resolvePacks(manifest, { lock, offline: true })
      if (Object.keys(scoped).length === folders.length) {
        const available = 'All pinned packs are available.'
        diagnostics.push(
          diagnostic(
            'ok',
            file,
            file === '.atlas/atlas.json'
              ? `${available} To migrate, move this file to root atlas.json and run atlas sync.`
              : available,
          ),
        )
        const lockMatches =
          lock !== undefined &&
          serializeLockfile(lock) ===
            serializeLockfile(lockSelections({ packs, scopes: scoped }))
        if (!invalidLock)
          diagnostics.push(
            lockMatches
              ? diagnostic('ok', lockFile, 'Lock matches the selected packs.')
              : diagnostic(
                  'fail',
                  lockFile,
                  `Lock is missing or stale. Run atlas sync${this.#scope === 'user' ? ' --scope user' : ''}.`,
                ),
          )
      }
      file = this.#label(join(this.#directory, 'rules'))
      const section = renderGuidance(this.#root, packs, this.#scope, {
        folders,
      })
      if (this.#scope === 'project') {
        projectSection = section
      } else {
        diagnostics.push(
          ...this.#targets(hosts, section).flatMap((target) =>
            this.#checkTarget(target),
          ),
        )
        diagnostics.push(...this.#checkUserHosts(hosts))
      }
    } catch (error) {
      diagnostics.push(diagnostic('fail', file, errorMessage(error)))
    }
    if (this.#scope === 'project') {
      const [target] = this.#targets([], projectSection ?? '')
      diagnostics.push(
        ...this.#checkTarget(target!, projectSection !== undefined),
        ...this.#checkProjectFiles(),
      )
    }
    return [...diagnostics, ...this.#checkSkills(selected)]
  }

  #checkSkills(selected: RegisteredHost['id'][]) {
    const diagnostics: Diagnostic[] = []
    try {
      const state = stat(
        this.#scope === 'user'
          ? this.#destination(this.#directory)
          : this.#directory,
      )
      if (!state || state.isDirectory()) {
        diagnostics.push(
          ...skillDiagnostics(
            this.#root,
            this.#scope,
            selected,
            this.#homeOverride,
          ),
        )
      }
    } catch (error) {
      diagnostics.push(diagnostic('fail', 'skills', errorMessage(error)))
    }
    return diagnostics
  }
}

function readScopeReceipts(path?: string): ScopeReceipts {
  const raw = path === undefined ? undefined : readOptional(path)
  const parsed = raw === undefined ? {} : JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`Invalid scope ownership records in ${path}.`)
  for (const receipt of Object.values(parsed) as ScopeReceipt[]) {
    if (
      !receipt ||
      !/^[a-f0-9]{64}$/.test(receipt.identity) ||
      typeof receipt.created !== 'boolean'
    ) {
      throw new Error(`Invalid scope ownership record in ${path}.`)
    }
    const { insertion } = receipt
    if (
      insertion !== undefined &&
      (!insertion ||
        !/^[a-f0-9]{64}$/.test(insertion.prefix) ||
        !/^(?:\r?\n){0,2}$/.test(insertion.gap) ||
        !/^(?:\r?\n)$/.test(insertion.newline))
    ) {
      throw new Error(`Invalid scope insertion record in ${path}.`)
    }
  }
  return Object.assign(Object.create(null), parsed)
}

const generated = /^local-[a-f0-9]{12}$/

// Another generated source with the same route text that already selects this pack.
// An upgrade can leave one, since it keeps alias names while storing new routes.
function duplicateSource(
  manifest: Manifest,
  alias: string,
  route: string,
  pack: string,
) {
  const groups = [
    manifest.packs,
    ...Object.values(manifest.scopes ?? {}).map(({ packs }) => packs),
  ]
  return Object.entries(manifest.sources ?? {}).find(
    ([name, source]) =>
      name !== alias &&
      generated.test(name) &&
      guidanceRoute(source) === route &&
      groups.some((group) => Object.hasOwn(group, `${name}/${pack}`)),
  )?.[0]
}

// The route guidance packs read, including the guidance route of a split source.
function guidanceRoute(source: SourceSpec) {
  return isSplitSource(source) ? source.guidance : source
}

function hasAbsoluteSources(manifest: Manifest) {
  return Object.values(manifest.sources ?? {}).some(
    (source) => typeof source === 'string' && isAbsolute(source),
  )
}

function raceMessage(file: string, written: string[]) {
  return `${file} changed during sync. Rerun the command. Already written: ${written.length ? written.join(', ') : 'none'}.`
}

function lockSelections(resolved: PackGroups<Selection>): Lockfile {
  const lockPacks = (packs: Record<string, Selection>) =>
    Object.fromEntries(
      Object.entries(packs).map(([name, { lock }]) => [name, lock]),
    )
  const scopes = Object.fromEntries(
    Object.entries(resolved.scopes ?? {}).map(([folder, { packs }]) => [
      folder,
      { packs: lockPacks(packs) },
    ]),
  )
  return { schema: 1, packs: lockPacks(resolved.packs), scopes }
}
