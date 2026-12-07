import { join } from 'node:path'
import { atlasDirectory, portablePath } from '../files/index.ts'
import {
  hosts as registry,
  type RegisteredHost,
  userHome,
} from '../hosts/index.ts'
import { type Manifest } from '../manifest/index.ts'
import {
  codexDiscovery,
  guidanceBudget,
  guidanceReader,
  inheritedGuidance,
  projectPathLabel,
  manifestLocation,
  projectPathChain,
  readLock,
  readManifest,
  targetHosts,
  type ProjectContext,
} from '../project/index.ts'
import { installedSkills } from '../skills/index.ts'
import {
  projectGuidanceFiles,
  personalGuidanceFiles,
} from './guidance-files.ts'
import { explainGroups } from './groups.ts'
import { explainLocation } from './location.ts'
import {
  type ExplainedFile,
  type ExplainedHost,
  type ExplainOptions,
  type ExplainResult,
} from './types.ts'

export async function explain(options: ExplainOptions): Promise<ExplainResult> {
  const scopeKind = options.scope ?? 'project'

  const { context, path, relativeDirectory } = explainLocation({
    ...options,
    scope: scopeKind,
  })

  atlasDirectory(context.root)

  const manifest = readManifest(context, manifestLocation(context))
  const lock = readLock(context)
  const directories = projectPathChain(context.root, relativeDirectory)

  const configured = new Map(
    Object.keys(manifest.scopes ?? {}).map((scopeFolder) => [
      join(context.root, scopeFolder),
      scopeFolder,
    ]),
  )

  const scopeFolders = directories.flatMap((directory) => {
    const scopeFolder = configured.get(directory)

    return scopeFolder === undefined ? [] : [scopeFolder]
  })

  const groups = await explainGroups(context, manifest, lock, scopeFolders)
  const hosts = requestedHosts(context, manifest, options.hosts)

  const installed = installedSkills(
    { directory: context.root, scope: scopeKind },
    hosts,
  )

  return {
    schema: 1,
    scope: scopeKind,
    root: portablePath(context.root),
    path,
    folder: scopeFolders.at(-1) ?? null,
    groups,
    hosts: hosts.map((host): ExplainedHost => {
      const read = guidanceReader((path) => projectPathLabel(context, path))

      const codex =
        scopeKind === 'project' && host.id === 'codex'
          ? codexDiscovery(userHome(options.home), options.home, read.report)
          : undefined

      const inherited = inheritedGuidance(context, host, {
        directories,
        home: options.home,
        codex,
        read,
      })

      const files =
        scopeKind === 'project'
          ? projectGuidanceFiles(context, host, {
              directories,
              scopeFolders,
              read,
              codexFallbacks: codex?.fallbacks,
              inheritedClaude:
                host.id === 'claude' &&
                inherited?.files.some(({ path }) =>
                  /(?:^|\/)CLAUDE(?:\.local)?\.md$/.test(path),
                ),
            })
          : personalGuidanceFiles(context, host, read)

      const copies = installed.get(host.id)

      const skills = (copies?.skills ?? []).map((skill) => ({
        ...skill,
        path: projectPathLabel(context, skill.path),
      }))

      const activeFiles = read.codexUnavailable ? [] : files

      const activeInherited = read.codexUnavailable
        ? { files: [], bytes: 0 }
        : inherited

      const budgets = hostBudgets(context, host, activeFiles, activeInherited)

      const diagnostics = [
        ...read.diagnostics,
        ...Array.from(copies?.unreadable ?? [], (path) => ({
          path: projectPathLabel(context, path),
          message: 'Could not read the skill path.',
        })),
      ]

      return {
        id: host.id,
        files: activeFiles,
        inheritedGuidance: activeInherited,
        budgets,
        skills,
        diagnostics,
      }
    }),
  }
}

function requestedHosts(
  context: ProjectContext,
  manifest: Manifest,
  selection: ExplainOptions['hosts'],
): readonly RegisteredHost[] {
  if (selection === 'all') return registry

  if (selection !== undefined) {
    return registry.filter(({ id }) => selection.includes(id))
  }

  if (context.scope === 'user') return targetHosts(context, manifest)

  return registry
}

function hostBudgets(
  context: ProjectContext,
  host: RegisteredHost,
  files: ExplainedFile[],
  inherited: ExplainedHost['inheritedGuidance'],
): ExplainedHost['budgets'] {
  const budgets = []

  if (host.id === 'codex' && context.scope === 'project') {
    budgets.push(
      guidanceBudget('codex', [...(inherited?.files ?? []), ...files]),
    )
  }

  if (host.id === 'antigravity') {
    budgets.push(...files.map((file) => guidanceBudget('antigravity', [file])))
  }

  return budgets.map(({ limit, bytes, files }) => ({
    limit,
    bytes,
    over: bytes > limit,
    files: files.map(({ path }) => path),
  }))
}
