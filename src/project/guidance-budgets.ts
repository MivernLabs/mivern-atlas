import { readBytes } from '../files/index.ts'
import { activeCodexInstructions, guidanceLimits } from '../hosts/index.ts'
import { type ProjectContext, label } from './context.ts'
import { hostDestination } from './host-targets.ts'
import { projectPathChain } from './scopes/index.ts'

export type GuidanceFileSize = { path: string; bytes: number }

export function codexGuidanceChain(
  context: ProjectContext,
  folder?: string,
  projected?: GuidanceFileSize,
): GuidanceFileSize[] {
  const chain: GuidanceFileSize[] = []

  for (const directory of projectPathChain(context.root, folder)) {
    const path = activeCodexInstructions(directory)
    const file = label(context, path)

    if (projected?.path === file) {
      if (projected.bytes) chain.push(projected)

      continue
    }

    const current = readBytes(hostDestination(context, path))

    if (current && /\P{White_Space}/u.test(current.toString('utf8')))
      chain.push({ path: file, bytes: current.length })
  }

  return chain
}

export function totalGuidanceBytes(
  files: readonly { bytes: number }[],
): number {
  return files.reduce((sum, file) => sum + file.bytes, 0)
}

export type GuidanceBudget = {
  host: keyof typeof guidanceLimits
  limit: number
  bytes: number
  files: GuidanceFileSize[]
}

export function guidanceBudget(
  host: GuidanceBudget['host'],
  files: GuidanceFileSize[],
): GuidanceBudget {
  return {
    host,
    limit: guidanceLimits[host],
    bytes: totalGuidanceBytes(files),
    files,
  }
}
