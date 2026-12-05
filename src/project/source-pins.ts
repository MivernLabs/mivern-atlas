import { join } from 'node:path'
import { GithubFileMissing, type GithubSource } from '../github/index.ts'
import { AtlasError } from '../errors/index.ts'
import {
  type Manifest,
  type Pin,
  type Selection,
  PackVersionMissing,
  selectPack,
} from '../manifest/index.ts'
import {
  checkSourceSkillPins,
  readCatalogSkills,
  personalCatalogSkills,
} from '../skills/index.ts'
import {
  createProject,
  scopedStep,
  scopeFlags,
  type ProjectContext,
} from './context.ts'
import { sourceRoot } from './sources.ts'

export function sourcePackPins(manifest: Manifest, alias: string) {
  const prefix = `${alias}/`

  const groups = [
    { folder: undefined, packs: manifest.packs },
    ...Object.entries(manifest.scopes ?? {}).map(([folder, { packs }]) => ({
      folder,
      packs,
    })),
  ]

  return groups.flatMap(({ folder, packs }) =>
    Object.entries(packs).flatMap(([name, pin]) =>
      // The manifest parser accepts only structured pins for qualified names.
      name.startsWith(prefix)
        ? [{ folder, name, pin: pin as Exclude<Pin, string> }]
        : [],
    ),
  )
}

export function sourceSkills(context: ProjectContext, alias: string) {
  const local = readCatalogSkills(
    context.cwd,
    context.scope,
    alias,
    context.homeOverride,
  )

  const personal =
    context.scope === 'project'
      ? personalCatalogSkills(context.root, alias, context.homeOverride)
      : undefined

  return { local, personal }
}

export async function verifySourcePins(
  context: ProjectContext,
  manifest: Manifest,
  alias: string,
  source: GithubSource,
) {
  const failures: string[] = []
  const steps: ReturnType<typeof scopedStep>[] = []
  const overrides = new Map<string | undefined, Map<string, Selection>>()

  for (const { name, folder, pin } of sourcePackPins(manifest, alias)) {
    try {
      const checked = await selectPack(
        sourceRoot(context, manifest),
        manifest.sources,
        name,
        pin,
        { onProgress: context.onProgress },
      )

      const group = overrides.get(folder) ?? new Map<string, Selection>()
      group.set(name, checked)
      overrides.set(folder, group)
    } catch (error) {
      let reason: string

      if (
        error instanceof PackVersionMissing ||
        error instanceof GithubFileMissing
      )
        reason = 'missing'
      else if (
        error instanceof AtlasError &&
        error.code === 'github-pack-changed'
      )
        reason = 'changed'
      // Access failures keep their own advice and stop further requests.
      else throw error

      const place = folder === undefined ? 'root' : `scope "${folder}"`

      failures.push(
        `Pack ${name}@${pin.version} (${place}) ${reason === 'missing' ? 'is missing' : 'changed'} at the new commit.`,
      )

      steps.push(scopedStep(context, `atlas remove ${name}`, folder))
    }
  }

  const { local, personal } = sourceSkills(context, alias)

  const check = async (scope: ProjectContext, selections: typeof local) => {
    const result = await checkSourceSkillPins(context.cwd, selections, {
      scope: scope.scope,
      flags: scopeFlags(scope),
      onProgress: context.onProgress,
      source,
    })

    for (const { name, selection, reason } of result.failures) {
      const place = scope.scope === 'user' ? ' in your personal profile' : ''

      failures.push(
        `Skill ${name} (${selection.request})${place} ${reason === 'missing' ? 'is missing' : 'changed'} at the new commit.`,
      )

      steps.push(scopedStep(scope, `atlas skill remove ${name}`))
    }

    return result.revisions
  }

  const revisions = await check(context, local)

  if (personal)
    await check(
      createProject(context.cwd, 'user', context.homeOverride),
      personal,
    )

  if (failures.length > 0)
    throw new AtlasError(
      'source-update-pins',
      `Cannot move source "${alias}" to ${source.ref}.`,
      {
        details: failures,
        next: [
          'Pass a --ref that keeps these versions unchanged, or ask the catalog maintainer to restore them.',
          'To replace the affected selections, run these commands.',
          ...steps,
          [
            'Then run ',
            ...scopedStep(context, 'atlas source update'),
            ' again and add them back.',
          ],
        ],
      },
    )

  const lock = local.ledger.planRevisions(revisions)

  return {
    overrides,
    skillLock: lock && {
      path: join(context.root, lock.route),
      text: lock.text,
    },
  }
}
