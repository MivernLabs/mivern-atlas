import { join } from 'node:path'
import { readBytes } from '../files/index.ts'
import { activeCodexInstructions } from '../hosts/index.ts'
import { type ProjectContext, label } from './context.ts'
import { hostDestination } from './host-targets.ts'

export type GuidanceFileSize = { path: string; bytes: number }

export function codexGuidanceChain(
  context: ProjectContext,
  folder?: string,
  projected?: GuidanceFileSize,
): GuidanceFileSize[] {
  const chain: GuidanceFileSize[] = []
  let directory = context.root

  for (const component of ['', ...(folder?.split('/') ?? [])]) {
    directory = join(directory, component)
    const path = activeCodexInstructions(directory)
    const file = label(context, path)

    const bytes =
      projected?.path === file
        ? projected.bytes
        : readBytes(hostDestination(context, path))?.length

    if (bytes) chain.push({ path: file, bytes })
  }

  return chain
}

export function totalGuidanceBytes(
  files: readonly { bytes: number }[],
): number {
  return files.reduce((sum, file) => sum + file.bytes, 0)
}
