import { join } from 'node:path'
import { type Diagnostic, diagnostic, mark } from '../../output/index.ts'
import { targetHosts, projectHostWarnings, targets } from '../host-targets.ts'
import { allHosts } from '../../hosts/index.ts'
import {
  type ProjectContext,
  label,
  initCommand,
  scopeFlags,
  scopedStep,
} from '../context.ts'
import { validateState, hasDirectory } from '../write-lock.ts'
import {
  type ManifestLocation,
  manifestLocation,
  readManifest,
} from '../manifest-file.ts'
import { readLock } from '../lockfile.ts'
import { AtlasError, errorMessage } from '../../errors/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import { unprintablePathReason, portablePath, stat } from '../../files/index.ts'
import { type Lockfile, serializeLockfile } from '../../lock/index.ts'
import {
  type Manifest,
  type PackGroups,
  type Selection,
  isSplitSource,
} from '../../manifest/index.ts'
import { type SkillSyncPlan } from '../../skills/index.ts'
import {
  guidanceRoute,
  generated,
  duplicateSource,
  sourceDirectory,
  sourcePortability,
} from '../sources.ts'
import { resolvePacks } from '../selection.ts'
import { lockSelections } from '../write-plan.ts'
import { renderGuidance } from '../../guidance/index.ts'
import { type ToggleGroup, toggleGroup } from '../toggles/index.ts'
import { findScopedSections } from '../scopes/index.ts'
import { checkPackOverlap, checkScope, checkRemovedScopes } from './scopes.ts'
import { checkSkills } from './skills.ts'
import { checkTarget, checkProjectFiles } from './guidance.ts'
import { checkUserHosts } from './hosts.ts'
import { checkDisabledSections } from './disabled.ts'
import {
  applyGuidanceResult,
  checkDoctorLocks,
  planGuidanceDestinations,
} from './sync-gate.ts'

export async function doctorProject(
  context: ProjectContext,
  platform: NodeJS.Platform = process.platform,
): Promise<Diagnostic[]> {
  checkGithubInterrupt()

  const diagnostics: Diagnostic[] = []
  let file = label(context, context.directory)
  let selected = context.scope === 'project' ? allHosts : []
  let projectSection: string | undefined
  let syncPlan: SkillSyncPlan = { kind: 'stopped' }

  try {
    if (context.scope === 'user')
      selected = targetHosts(context, { schema: 1, packs: {} }).map(
        ({ id }) => id,
      )

    validateState(context)

    let projectManifest:
      { location: ManifestLocation; manifest: Manifest } | undefined

    // Project sync validates atlas.json before taking either write lock.
    if (context.scope === 'project') {
      if (!hasDirectory(context))
        throw new Error(
          `Missing .atlas directory. Run ${initCommand(context)}.`,
        )

      file = label(context, context.manifest)
      const projectLocation = manifestLocation(context)
      file = projectLocation.label

      projectManifest = {
        location: projectLocation,
        manifest: readManifest(context, projectLocation),
      }
    }

    const locks = checkDoctorLocks(context)
    diagnostics.push(...locks.diagnostics)

    if (context.scope === 'user' && !stat(context.manifest)) {
      diagnostics.push(
        diagnostic(
          'warn',
          label(context, context.manifest),
          'No personal guidance profile.',
          ['Run ', ...scopedStep(context, 'atlas init'), '.'],
        ),
      )

      const detected = targetHosts(context, { schema: 1, packs: {} })

      diagnostics.push(
        ...projectHostWarnings(context, detected).map((message) =>
          diagnostic('warn', 'hosts', message),
        ),
      )

      const skills = await checkSkills(
        context,
        selected,
        locks.heldLock ? { kind: 'stopped' } : { kind: 'unprofiled' },
      )

      checkGithubInterrupt()

      return [...diagnostics, ...skills]
    }

    if (context.scope === 'user' && !hasDirectory(context))
      throw new Error(`Missing .atlas directory. Run ${initCommand(context)}.`)

    file = label(context, context.manifest)
    const location = projectManifest?.location ?? manifestLocation(context)
    const lockFile = label(context, context.lockfile)
    file = lockFile
    let lock: Lockfile | undefined
    let invalidLock = false

    try {
      lock = readLock(context)
    } catch (error) {
      invalidLock = true
      diagnostics.push(diagnostic('fail', lockFile, doctorMessage(error)))
    }

    file = location.label

    const manifest =
      projectManifest?.manifest ?? readManifest(context, location)

    const hosts = targetHosts(context, manifest)

    if (context.scope === 'user') selected = hosts.map(({ id }) => id)

    const scoped: NonNullable<PackGroups<Selection>['scopes']> =
      Object.create(null)

    const folders = Object.keys(manifest.scopes ?? {})
    diagnostics.push(...checkPackOverlap(manifest))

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
          const pack = name.slice(alias.length + 1)
          const flags = scopeFlags(context, platform)

          diagnostics.push(
            diagnostic('warn', location.label, [
              'Pack ',
              mark('pack', pack),
              ` is selected from both ${twin} and ${alias}, which name the same folder. `,
              ...(flags === undefined
                ? [
                    `Remove ${twin}/${pack} to keep one. ${unprintablePathReason(platform)}`,
                  ]
                : [
                    'Run ',
                    mark('command', `atlas remove ${twin}/${pack}${flags}`),
                    ' to keep one.',
                  ]),
            ]),
          )
        }
      }
    }

    // A split source stays visible: guidance and skills read different folders.
    for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
      if (!isSplitSource(source)) continue

      diagnostics.push(
        diagnostic('info', location.label, [
          `Source ${alias} reads guidance packs from `,
          mark(
            'path',
            portablePath(sourceDirectory(context, manifest, source.guidance)),
          ),
          ' and skills from ',
          mark(
            'path',
            portablePath(sourceDirectory(context, manifest, source.skills)),
          ),
          '.',
        ]),
      )
    }

    for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
      const note = sourcePortability(context, manifest, alias, source)

      if (note) diagnostics.push(diagnostic('warn', location.label, note))
    }

    const groups: ToggleGroup[] = []

    for (const folder of folders) {
      let packs: Record<string, Selection> | undefined
      let group: ToggleGroup | undefined

      try {
        packs = await resolvePacks(context, manifest, {
          lock,
          folder,
          offline: true,
        })

        checkGithubInterrupt()

        scoped[folder] = { packs }

        group = toggleGroup(packs, manifest.scopes?.[folder]?.disabled, folder)
        groups.push(group)
      } catch (error) {
        checkGithubInterrupt()
        diagnostics.push(diagnostic('fail', folder, doctorMessage(error)))
      }

      try {
        diagnostics.push(
          ...checkScope(context, folder, packs, {
            nestedScopes: folders,
            toggles: group?.toggles,
          }),
        )
      } catch (error) {
        checkGithubInterrupt()
        diagnostics.push(diagnostic('fail', folder, doctorMessage(error)))
      }
    }

    if (context.scope === 'project')
      diagnostics.push(
        ...checkRemovedScopes(findScopedSections(context), folders, platform),
      )

    const packs = await resolvePacks(context, manifest, { lock, offline: true })
    checkGithubInterrupt()

    const root = toggleGroup(packs, manifest.disabled)

    diagnostics.push(
      ...checkDisabledSections(
        context,
        location.label,
        [root, ...groups],
        platform,
      ),
    )

    if (Object.keys(scoped).length === folders.length) {
      const available = 'All pinned packs are available.'

      diagnostics.push(
        diagnostic(
          'ok',
          file,
          file === '.atlas/atlas.json'
            ? [
                available,
                ' To migrate, move this file to root ',
                mark('path', 'atlas.json'),
                ' and run ',
                mark('command', 'atlas sync'),
                '.',
              ]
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
            : diagnostic('fail', lockFile, 'Lock is missing or stale.', [
                'Run ',
                ...scopedStep(context, 'atlas sync'),
                '.',
              ]),
        )
    }

    file = label(context, join(context.directory, 'rules'))

    const section = renderGuidance(context.root, packs, context.scope, {
      folders,
      toggles: root.toggles,
    })

    if (context.scope === 'project') {
      projectSection = section
    } else {
      diagnostics.push(
        ...targets(context, hosts, section).flatMap((target) =>
          checkTarget(context, target),
        ),
      )

      diagnostics.push(...checkUserHosts(context, hosts))
    }

    if (locks.heldLock) {
      syncPlan = { kind: 'stopped' }
    } else if (!invalidLock && Object.keys(scoped).length === folders.length) {
      syncPlan = planGuidanceDestinations(context, location, manifest, {
        packs,
        scopes: scoped,
      })
    }
  } catch (error) {
    checkGithubInterrupt()
    diagnostics.push(diagnostic('fail', file, doctorMessage(error)))
  }

  if (context.scope === 'project') {
    const [target] = targets(context, [], projectSection ?? '')

    diagnostics.push(
      ...checkTarget(context, target!, projectSection !== undefined),
      ...checkProjectFiles(context),
    )
  }

  applyGuidanceResult(diagnostics, syncPlan)

  const skills = await checkSkills(context, selected, syncPlan)
  checkGithubInterrupt()

  return [...diagnostics, ...skills]
}

function doctorMessage(error: unknown): string {
  return error instanceof AtlasError
    ? error.diagnosticMessage
    : errorMessage(error)
}
