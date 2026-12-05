import { join } from 'node:path'
import { atlasDirectory, portablePath } from '../files/index.ts'
import { hosts as registry, type RegisteredHost } from '../hosts/index.ts'
import {
  guidanceBudget,
  label,
  manifestLocation,
  projectPathChain,
  readLock,
  readManifest,
  targetHosts,
} from '../project/index.ts'
import { installedSkills } from '../skills/index.ts'
import {
  projectGuidanceFiles,
  personalGuidanceFiles,
} from './guidance-files.ts'
import { explainGroups } from './groups.ts'
import { explainLocation } from './location.ts'
import {
  type ExplainedHost,
  type ExplainOptions,
  type ExplainResult,
} from './types.ts'

export type { ExplainOptions, ExplainResult } from './types.ts'

export async function explain(options: ExplainOptions): Promise<ExplainResult> {
  const scope = options.scope ?? 'project'
  const { context, path, folder } = explainLocation({ ...options, scope })
  atlasDirectory(context.root)

  const manifest = readManifest(context, manifestLocation(context))
  const lock = readLock(context)

  const directories = projectPathChain(context.root, folder)

  const configured = new Map(
    Object.keys(manifest.scopes ?? {}).map((scope) => [
      join(context.root, scope),
      scope,
    ]),
  )

  const scopes = directories.flatMap((directory) => {
    const configuredScope = configured.get(directory)

    return configuredScope === undefined ? [] : [configuredScope]
  })

  const groups = await explainGroups(context, manifest, lock, scopes)
  // A filter can inspect any registered host. The default user view uses
  // the same pinned or detected host list as sync.
  const personalHosts = scope === 'user' ? targetHosts(context, manifest) : []

  const hosts: readonly RegisteredHost[] =
    options.hosts === 'all' ||
    (options.hosts === undefined && scope === 'project')
      ? registry
      : options.hosts === undefined
        ? personalHosts
        : registry.filter(({ id }) => options.hosts?.includes(id))

  const installed = installedSkills({ directory: context.root, scope }, hosts)

  return {
    schema: 1,
    scope,
    root: portablePath(context.root),
    path,
    folder: scopes.at(-1) ?? null,
    groups,
    hosts: hosts.map((host): ExplainedHost => {
      const files =
        scope === 'project'
          ? projectGuidanceFiles(context, host, { folder, directories, scopes })
          : personalHosts.some(({ id }) => id === host.id)
            ? personalGuidanceFiles(context, host)
            : []

      const skills = (installed.get(host.id) ?? []).map((skill) => ({
        ...skill,
        path: label(context, skill.path),
      }))

      const budgets =
        host.id === 'codex' && scope === 'project'
          ? [guidanceBudget('codex', files)]
          : host.id === 'antigravity'
            ? files.map((file) => guidanceBudget('antigravity', [file]))
            : []

      return {
        id: host.id,
        files,
        budgets: budgets.map(({ limit, bytes, files }) => ({
          limit,
          bytes,
          over: bytes > limit,
          files: files.map(({ path }) => path),
        })),
        skills,
      }
    }),
  }
}
