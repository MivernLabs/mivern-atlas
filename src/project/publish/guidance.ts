import { join } from 'node:path'
import {
  type StagedChange,
  type StagedFile,
  fileIdentity,
  readBytes,
} from '../../files/index.ts'
import { sectionInsertion } from '../../guidance/index.ts'
import { type ProjectContext } from '../context.ts'
import { type FileWrite } from '../write-plan.ts'
import { scopeDirectory, type ScopeReceipts } from '../scopes/index.ts'
import { hostDestination, claudeFiles } from '../host-targets.ts'
import { raceMessage } from './failure.ts'
import { validatePublishState } from './state.ts'

// A staged file, its label for messages, and the check that runs right
// before Atlas publishes it.
export type Step = {
  staged: StagedFile
  file: string
  beforePublish: (originalLink?: string) => void
}

// A staged guidance file. receipt builds its scope record from the identity
// the file has at its destination.
export type GuidanceStep = Step & {
  receipt?: (identity: string) => ScopeReceipts[string]
}

export type Stage = (
  destination: string,
  change: StagedChange,
  previous: Uint8Array | undefined,
) => StagedFile

// Checks and stages each guidance write of a plan.
export function stageGuidance(
  context: ProjectContext,
  {
    writes,
    receipts,
    removeFolder,
    beforeRename,
    stage,
  }: {
    writes: FileWrite[]
    receipts: ScopeReceipts
    removeFolder: string | undefined
    beforeRename: ((path: string) => void) | undefined
    stage: Stage
  },
): GuidanceStep[] {
  const steps: GuidanceStep[] = []

  for (const write of writes) {
    const { path, destination, file, current, value, folder, bridge } = write

    const checkCurrent = (originalLink?: string) =>
      checkGuidance(context, write, originalLink)

    checkCurrent()

    const identity =
      folder === undefined ? undefined : fileIdentity(destination)

    if (write.removeIdentity !== undefined && write.removeIdentity !== identity)
      throw new Error(raceMessage(file))

    const change: StagedChange =
      value === undefined ? 'remove' : bridge ? 'create' : 'replace'

    const staged = stage(destination, change, current)

    if (value !== undefined) staged.write(value)

    steps.push({
      staged,
      file,
      beforePublish: (originalLink) => {
        beforeRename?.(path)
        validatePublishState(context, originalLink)
        checkCurrent(originalLink)

        if (folder !== undefined && fileIdentity(destination) !== identity)
          throw new Error(raceMessage(file))
      },
      receipt: planReceipt(write, receipts, removeFolder, identity),
    })
  }

  return steps
}

// Receipts are written only for a managed insertion, a bridge or a file
// whose existing receipt still identifies it.
export function planReceipt(
  { file, folder, bridge, value, current }: FileWrite,
  receipts: ScopeReceipts,
  removeFolder: string | undefined,
  identity: string | undefined,
): GuidanceStep['receipt'] {
  if (folder === undefined || folder === removeFolder || value === undefined)
    return

  const prior = receipts[file]
  const recorded = prior?.identity === identity ? prior : undefined

  const insertion = bridge
    ? undefined
    : sectionInsertion(current, Buffer.from(value), file, folder)

  if (!recorded && !insertion && !bridge) return

  return (published) => ({
    identity: published,
    created: insertion
      ? current === undefined
      : (recorded?.created ?? current === undefined),
    insertion: insertion ?? recorded?.insertion,
  })
}

// The scope records after the steps publish, with each file's identity from
// identityOf, or undefined when the records stay as they are.
export function nextReceipts(
  receipts: ScopeReceipts,
  {
    steps,
    removeFolder,
    identityOf,
  }: {
    steps: GuidanceStep[]
    removeFolder: string | undefined
    identityOf: (staged: StagedFile) => string | undefined
  },
): ScopeReceipts | undefined {
  const next: ScopeReceipts = { ...receipts }
  let changed = false

  for (const { staged, file, receipt } of steps) {
    if (receipt === undefined) continue

    const identity = identityOf(staged)

    if (identity === undefined) throw new Error(raceMessage(file))

    next[file] = receipt(identity)
    changed = true
  }

  if (
    removeFolder !== undefined &&
    ['AGENTS.md', 'CLAUDE.md'].some((file) =>
      Object.hasOwn(receipts, `${removeFolder}/${file}`),
    )
  ) {
    delete next[`${removeFolder}/AGENTS.md`]
    delete next[`${removeFolder}/CLAUDE.md`]
    changed = true
  }

  return changed ? next : undefined
}

// Throws when the guidance file at write's destination no longer holds the
// bytes the plan read, or when a Claude bridge appeared for its scope.
function checkGuidance(
  context: ProjectContext,
  write: FileWrite,
  originalLink?: string,
): void {
  const { path, destination, file, current, boundary, folder, bridge } = write
  let unchanged = false

  try {
    const directory =
      folder === undefined ? undefined : scopeDirectory(context, folder)

    let hasBridge = false

    if (bridge && directory) {
      hostDestination(context, join(directory, '.claude', 'CLAUDE.md'))
      hasBridge = claudeFiles(context, directory).length > 0
    }

    if (
      !hasBridge &&
      hostDestination(context, path, { boundary, originalLink }) === destination
    ) {
      const latest = readBytes(destination)

      unchanged =
        current === undefined
          ? latest === undefined
          : latest !== undefined && current.equals(latest)
    }
  } catch (error) {
    throw new Error(raceMessage(file), { cause: error })
  }

  if (!unchanged) throw new Error(raceMessage(file))
}
