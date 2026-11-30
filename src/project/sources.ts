import { resolve, isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'
import { mark, symbol, toned, type OutputLine } from '../output/index.ts'
import {
  portablePath,
  type PathValue,
  pathValue,
  anchorPath,
  anchorRoute,
  physicalPath,
  inside,
} from '../files/index.ts'
import {
  type Manifest,
  storedRoute,
  type SourceSpec,
  isSplitSource,
  isSourceAlias,
  isGithubSubdir,
  isLocalSourcePath,
  type SplitSource,
} from '../manifest/index.ts'
import { skillsUseSource } from '../skills/index.ts'
import { resolveGithubCommit } from '../github/index.ts'
import { type ProjectContext } from './context.ts'
import { withUpgradeLock } from './write-lock.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { resolveSelections } from './selection.ts'
import { write } from './write-plan.ts'

// Where a manifest's local sources are read from. Schema 1 reads them from the
// root as written, as earlier versions did. Schema 2 follows anchorRoute.
export function sourceRoot(
  context: ProjectContext,
  manifest: Manifest,
): string | PathValue {
  return manifest.schema === 1 ? context.root : pathValue(context.root)
}

export function sourceDirectory(
  context: ProjectContext,
  manifest: Manifest,
  source: string,
): string {
  const root = sourceRoot(context, manifest)

  return typeof root === 'string'
    ? resolve(root, source)
    : anchorPath(root, source)
}

function personalSourcePath(context: ProjectContext, path: string) {
  // The working directory is physical while the home keeps its spelling, so relate both forms.
  return storedRoute(anchorRoute(pathValue(context.root), path))
}

export function sourcePortability(
  context: ProjectContext,
  manifest: Manifest,
  alias: string,
  source: SourceSpec,
): OutputLine | undefined {
  if (context.scope !== 'user') return
  if (isSplitSource(source))
    return (
      sourcePortability(context, manifest, alias, source.guidance) ??
      sourcePortability(context, manifest, alias, source.skills)
    )
  if (typeof source !== 'string') return

  const path = sourceDirectory(context, manifest, source)
  // A path that cannot be resolved for another reason than being missing is an error, as before.
  let destination: string

  try {
    destination = physicalPath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error

    destination = path
  }

  if (!inside(pathValue(context.directory).resolved, destination)) {
    return toned('warning', [
      'Source "',
      alias,
      '" resolves outside ',
      mark('path', '~/.atlas'),
      '. This profile is not portable with this source.',
    ])
  }
}

export function addSource(
  context: ProjectContext,
  alias: string,
  target: string,
  ref?: string,
  path?: string,
): Promise<OutputLine[]> {
  return withUpgradeLock(context, async (skillPaths) => {
    if (!isSourceAlias(alias))
      throw new Error(
        'Source aliases use lowercase letters, digits and hyphens.',
      )

    const location = manifestLocation(context)
    const manifest = manifestForWrite(context, location)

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
        context.cwd,
        context.scope,
        context.homeOverride,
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

      const commit = await resolveGithubCommit(
        { repo: target, ref, path },
        undefined,
        (repository) =>
          context.onProgress?.([
            `Looking up the ${alias} source on ${repository}`,
          ]),
      )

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
      const route = portablePath(target)

      if (
        !isLocalSourcePath(route) &&
        !(
          context.scope === 'user' &&
          isAbsolute(route) &&
          !/[\x00-\x1f]/.test(route)
        )
      )
        throw new Error(
          'Use a relative local source path or an HTTPS GitHub repository.',
        )

      // User-scope sources resolve from the home directory, so store the path the user typed relative to it.
      source =
        context.scope === 'user'
          ? personalSourcePath(context, resolve(context.cwd, route))
          : route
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

    const note = sourcePortability(context, manifest, alias, stored)

    const next = {
      ...manifest,
      sources: { ...manifest.sources, [alias]: stored },
    }

    const resolved = await resolveSelections(context, next, readLock(context))

    const { messages } = write(context, location, next, resolved, {
      writeManifest: true,
      skillPaths: skillPaths(),
    })

    const status = toned('success', [
      mark('verb', 'Added'),
      ' source ',
      alias,
      typeof source === 'string' ? '.' : ` at commit ${source.ref}.`,
    ])

    const route =
      typeof source === 'string'
        ? mark('path', portablePath(sourceDirectory(context, next, source)))
        : 'its repository'

    const lines: OutputLine[] = [status]

    if (
      typeof source === 'string' &&
      /^github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(target) &&
      !existsSync(sourceDirectory(context, next, source))
    ) {
      lines.push(
        toned('warning', [
          '"',
          mark('path', target),
          '" is not a folder here. Atlas registered it as a local path.\n  ',
          symbol('next'),
          ' For a GitHub catalog, register a new alias with ',
          mark(
            'command',
            `atlas source add <new-alias> https://${target} --ref <commit>`,
          ),
          '.',
        ]),
      )
    }

    if (existing !== undefined) {
      if (skillsKeep) {
        const skillFolder = sourceDirectory(
          context,
          next,
          (existing as SplitSource).skills,
        )

        lines.push([
          '  ',
          `Guidance packs now read source ${alias} from `,
          route,
          '. Skills keep reading ',
          mark('path', portablePath(skillFolder)),
          ', because skills still use it.',
        ])
      } else {
        lines.push([
          '  ',
          `Guidance packs and skills now both read source ${alias} from `,
          route,
          '.',
        ])
      }
    }

    return [...lines, ...(note ? [note] : []), ...messages]
  })
}

export const generated = /^local-[a-f0-9]{12}$/

// Another generated source with the same route text that already selects this pack.
// An upgrade can leave one, since it keeps alias names while storing new routes.
export function duplicateSource(
  manifest: Manifest,
  alias: string,
  route: string,
  pack: string,
): string | undefined {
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
export function guidanceRoute(source: SourceSpec) {
  return isSplitSource(source) ? source.guidance : source
}

export function hasAbsoluteSources(manifest: Manifest): boolean {
  return Object.values(manifest.sources ?? {}).some(
    (source) => typeof source === 'string' && isAbsolute(source),
  )
}
