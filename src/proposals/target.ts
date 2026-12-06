import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { AtlasError, isProgrammingError } from '../errors/index.ts'
import { readStateBytes, statForRead, writePath } from '../files/index.ts'
import {
  ruleDirectoryEntry,
  rulesLabel,
  visiblePath,
} from '../guidance/index.ts'
import { authoredRuleDirectory } from '../project/authored-rules.ts'
import { type ProjectContext } from '../project/context.ts'
import { manifestLocation, readManifest } from '../project/manifest-file.ts'
import { type ProposalDraft } from './record.ts'

type Target = {
  readonly path: string
  readonly current: Buffer | undefined
  readonly base: string | null
}

export function proposalFile(
  context: ProjectContext,
  { path, file }: Pick<ProposalDraft, 'path' | 'file'>,
): string {
  return `${rulesLabel(context.scope, path ?? undefined)}/${file}`
}

export function readTarget(
  context: ProjectContext,
  draft: ProposalDraft,
): Target {
  const label = proposalFile(context, draft)

  try {
    const { directory } = authoredRuleDirectory(
      context,
      draft.path ?? undefined,
    )

    if (context.scope === 'project' && draft.path === null)
      readManifest(context, manifestLocation(context))

    // Authored rules reject links even in a personal profile.
    const path = writePath(context.root, join(directory, draft.file), false)

    ruleDirectoryEntry(
      directory,
      rulesLabel(context.scope, draft.path ?? undefined),
    )

    const info = statForRead(path)

    if (info && (!info.isFile() || info.nlink !== 1))
      throw new Error('A rule must be a regular file with a single link.')

    const current = readStateBytes(path, label)

    const base =
      current === undefined
        ? null
        : createHash('sha256').update(current).digest('hex')

    return { path, current, base }
  } catch (error) {
    if (isProgrammingError(error)) throw error

    throw new AtlasError(
      'proposal-target',
      `Cannot use ${visiblePath(label)}. Choose an authored rule in an initialized Atlas scope.`,
    )
  }
}
