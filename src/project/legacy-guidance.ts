import { join } from 'node:path'
import { readBytes } from '../files/index.ts'
import { assertLegacyGuidance } from '../guidance/index.ts'
import { type ProjectContext } from './context.ts'

export type LegacyGuidance = { path: string; current: Buffer }

export function legacyGuidance(
  context: ProjectContext,
): LegacyGuidance | undefined {
  if (context.scope === 'user') return undefined

  const path = join(context.directory, 'AGENTS.md')
  const current = readBytes(path)

  if (current === undefined) return undefined

  assertLegacyGuidance(current.toString('utf8'))

  return { path, current }
}
