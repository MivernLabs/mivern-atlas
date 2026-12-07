import { join } from 'node:path'
import { type Lockfile } from '../lock/index.ts'
import { CachedPackMissing, type Manifest } from '../manifest/index.ts'
import { mark, type OutputLine } from '../output/index.ts'
import {
  type DestinationPlan,
  portablePath,
  readBytes,
} from '../files/index.ts'
import {
  assertGuidanceUnedited,
  GuidanceEditError,
  renderGuidance,
  type GuidanceTarget,
  guidancePlan,
  scopeClaudeBridge,
} from '../guidance/index.ts'
import { type ProjectContext, label, scopeFlags } from './context.ts'
import {
  hostDestination,
  claudeFiles,
  targets,
  targetHosts,
} from './host-targets.ts'
import { legacyGuidance } from './legacy-guidance.ts'
import { scopeTarget } from './scopes/index.ts'
import { resolvePacks } from './selection.ts'
import { toggleGroup } from './toggles/index.ts'
import { type FileResult } from './report.ts'
import { type FileWrite } from './write-plan.ts'

export async function checkGuidanceEdits(
  context: ProjectContext,
  manifest: Manifest,
  {
    lock,
    folder,
    changesPins,
  }: {
    lock: Lockfile | undefined
    folder: string | undefined
    changesPins: boolean
  },
): Promise<void> {
  legacyGuidance(context)

  const folders = Object.keys(manifest.scopes ?? {})

  if (folder !== undefined && !folders.includes(folder)) folders.push(folder)

  const hosts = context.scope === 'user' ? targetHosts(context, manifest) : []

  const guidance = [
    ...targets(context, hosts, ''),
    ...folders.map((scope) => scopeTarget(context, scope, undefined)),
  ]

  const command = { scope: context.scope, flags: scopeFlags(context) }
  const rendered = new Map<string | undefined, string>()

  for (const target of guidance) {
    const path = hostDestination(context, target.path, {
      boundary: target.boundary,
    })

    const current = readBytes(path)

    try {
      assertGuidanceUnedited(target, current, command)
    } catch (error) {
      if (
        !(error instanceof GuidanceEditError) ||
        (changesPins && target.folder === folder)
      )
        throw error

      // An unchanged group can accept an edited section if its rules now render
      // the same body. Use only local packs and verified pins for this check.
      let section = rendered.get(target.folder)

      if (section === undefined) {
        try {
          const packs = await resolvePacks(context, manifest, {
            lock,
            folder: target.folder,
            offline: true,
          })

          const group = toggleGroup(
            packs,
            target.folder === undefined
              ? manifest.disabled
              : manifest.scopes?.[target.folder]?.disabled,
            target.folder,
          )

          section =
            target.folder === undefined
              ? renderGuidance(context.root, packs, context.scope, {
                  folders,
                  toggles: group.toggles,
                })
              : scopeTarget(context, target.folder, group, folders).section

          rendered.set(target.folder, section)
        } catch (failure) {
          if (failure instanceof CachedPackMissing) throw error

          throw failure
        }
      }

      // Some personal targets render a bridge instead of the pack section.
      assertGuidanceUnedited(
        { ...target, section: target.section || section },
        current,
        command,
      )
    }
  }
}

export type MeasuredGuidance = {
  target: GuidanceTarget
  newline: string
  current: number | undefined
  currentManaged: boolean
  projected: number
}

export function planGuidanceWrites(
  context: ProjectContext,
  options: {
    guidance: GuidanceTarget[]
    folders: string[]
    destinations: DestinationPlan
    writes: FileWrite[]
    messages: OutputLine[]
    dryRun?: boolean
    legacy: boolean
    files: FileResult[] | undefined
  },
): MeasuredGuidance[] {
  const {
    guidance,
    folders,
    destinations,
    writes,
    messages,
    dryRun,
    legacy,
    files,
  } = options

  const command = { scope: context.scope, flags: scopeFlags(context) }

  const measured: MeasuredGuidance[] = []

  for (const target of guidance) {
    const destination = hostDestination(context, target.path, {
      boundary: target.boundary,
    })

    destinations.add(target.path, destination)
    const current = readBytes(destination)

    const { value, owned, newline } = guidancePlan(
      target,
      current,
      command,
      target.folder === undefined && legacy,
    )

    measured.push({
      target,
      newline,
      current: current?.length,
      currentManaged: value === undefined || owned?.before !== undefined,
      projected: (value ?? current)?.length ?? 0,
    })

    const route =
      destination === target.path
        ? target.file
        : portablePath(`${target.path} -> ${destination}`)

    if (value !== undefined) {
      writes.push({
        path: target.path,
        destination,
        file: target.file,
        current,
        value,
        owned,
        folder: target.folder,
        boundary: target.boundary,
      })
    }

    if (files) files.push({ path: route, changed: value !== undefined })
    else if (
      context.scope === 'user' &&
      (value !== undefined || destination !== target.path)
    ) {
      messages.push(
        value === undefined
          ? ['Current: ', mark('path', route)]
          : [`${dryRun ? 'Would write' : 'Wrote'} `, mark('path', route), '.'],
      )
    }
  }

  for (const folder of folders) {
    const directory = join(context.root, folder)

    if (claudeFiles(context, directory).length > 0) continue

    hostDestination(context, join(directory, '.claude', 'CLAUDE.md'))
    const path = join(directory, 'CLAUDE.md')
    const destination = hostDestination(context, path)
    const file = label(context, path)
    destinations.add(path, destination)

    writes.push({
      path,
      destination,
      file,
      folder,
      value: scopeClaudeBridge,
      owned: { before: undefined, after: scopeClaudeBridge },
      current: undefined,
      bridge: true,
    })

    if (files) files.push({ path: file, changed: true })
    else
      messages.push([
        `${dryRun ? 'Would create' : 'Created'} `,
        mark('path', file),
        '.',
      ])
  }

  return measured
}
