import { join } from 'node:path'
import { atlasDirectory } from '../files/index.ts'
import { rulesLabel } from '../guidance/index.ts'
import { type ProjectContext } from './context.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import {
  scopeDirectory,
  unknownScopeError,
  validateProjectScope,
  validateScopeSpelling,
} from './scopes/index.ts'

export function authoredRuleDirectory(
  context: ProjectContext,
  folder?: string,
): { directory: string; base: string } {
  const state = atlasDirectory(context.root)

  if (folder === undefined)
    return { directory: join(state, 'rules'), base: context.root }

  validateProjectScope(context, folder)
  const manifest = readManifest(context, manifestLocation(context))
  const configured = Object.keys(manifest.scopes ?? {})

  validateScopeSpelling(folder, configured)

  if (!configured.includes(folder)) throw unknownScopeError(folder, configured)

  const base = scopeDirectory(context, folder, configured)

  return { directory: join(context.root, rulesLabel('project', folder)), base }
}
