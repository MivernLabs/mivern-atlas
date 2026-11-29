import { join } from 'node:path'
import { mark, type OutputLine } from '../output/index.ts'
import {
  type DestinationPlan,
  portablePath,
  readBytes,
} from '../files/index.ts'
import {
  type GuidanceTarget,
  planGuidance,
  scopeClaudeBridge,
} from '../guidance/index.ts'
import { type ProjectContext, label } from './context.ts'
import { hostDestination, claudeFiles } from './host-targets.ts'
import { type FileResult } from './report.ts'
import { type FileWrite } from './write-plan.ts'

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
): void {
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

  for (const target of guidance) {
    const destination = hostDestination(context, target.path, target.boundary)
    destinations.add(target.path, destination)
    const current = readBytes(destination)

    const value = planGuidance(
      target,
      current,
      context.scope,
      target.folder === undefined && legacy,
    )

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
}
