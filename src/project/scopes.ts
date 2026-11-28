import { join } from 'node:path'
import {
  type SectionInsertion,
  type GuidanceTarget,
  renderGuidance,
  scopeRules,
  removeScopedSection,
  scopeClaudeBridge,
} from '../guidance/index.ts'
import {
  portablePath,
  stat,
  type DestinationPlan,
  readBytes,
  fileIdentity,
  readOptional,
} from '../files/index.ts'
import { type Selection, validateScopePath } from '../manifest/index.ts'
import { type ProjectContext, destination, label } from './context.ts'
import {
  readManifest,
  manifestLocation,
  manifestForWrite,
} from './manifest-file.ts'
import { withUpgradeLock } from './write-lock.ts'
import { readLock } from './lockfile.ts'
import { resolveSelections } from './selection.ts'
import { writePlan, type FileWrite } from './write-plan.ts'
import { hostDestination, claudeFiles } from './host-targets.ts'
import { scopedSection, foreignSection } from './scope-output.ts'

type ScopeReceipt = {
  identity: string
  created: boolean
  insertion?: SectionInsertion
}

export type ScopeReceipts = Record<string, ScopeReceipt>

export function scopeDirectory(
  context: ProjectContext,
  folder: string,
): string {
  const directory = destination(context, join(context.root, folder))

  if (!stat(directory)?.isDirectory())
    throw new Error(
      `Scope directory "${folder}" does not exist or is not a directory. Create it or run atlas scope remove "${folder}".`,
    )

  return directory
}

export function scopeTarget(
  context: ProjectContext,
  folder: string,
  packs: Record<string, Selection> | undefined,
  nestedScopes?: string[],
): GuidanceTarget {
  const directory = scopeDirectory(context, folder)
  const path = join(directory, 'AGENTS.md')

  return {
    path,
    file: label(context, path),
    folder,
    section: packs
      ? renderGuidance(context.root, packs, 'project', { folder, nestedScopes })
      : '',
  }
}

export function validateProjectScope(
  context: ProjectContext,
  folder?: string,
): void {
  if (context.scope === 'user')
    throw new Error('Per-path scopes are only supported in projects.')
  if (folder !== undefined) validateScopePath(folder)
}

export function listScopes(context: ProjectContext): string {
  validateProjectScope(context)
  const manifest = readManifest(context, manifestLocation(context))
  const scopes = Object.entries(manifest.scopes ?? {})

  if (scopes.length === 0) return 'No per-path scopes configured.'

  return scopes
    .map(([folder, { packs }]) => {
      const selected = Object.entries(packs).map(
        ([name, pin]) =>
          `${name}@${typeof pin === 'string' ? pin : pin.version}`,
      )

      const rules = scopeRules(
        context.root,
        folder,
        scopes.map(([path]) => path),
      ).map(({ file }) => file)

      return `${folder}\n  Packs: ${selected.join(', ') || 'none'}\n  Rules: ${rules.join(', ') || 'none'}`
    })
    .join('\n')
}

export function removeScope(
  context: ProjectContext,
  folder: string,
): Promise<string> {
  validateProjectScope(context, folder)

  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    const { scopes = {}, ...manifest } = manifestForWrite(context, location)

    const known = Object.hasOwn(scopes, folder)

    // A folder that a removed scope left managed output in can be cleaned
    // the same way.
    if (!known && scopedSection(context, folder) === undefined)
      throw new Error(`Unknown scope "${folder}". Run atlas scope list.`)

    delete scopes[folder]

    const next =
      Object.keys(scopes).length > 0 ? { ...manifest, scopes } : manifest

    const resolved = await resolveSelections(context, next, readLock(context))

    const plan = writePlan(context, location, next, resolved, {
      writeManifest: true,
      removeFolder: folder,
    })

    plan.apply(context.beforeGuidanceRename)

    return [
      known
        ? `Removed scope ${folder} and synced guidance.`
        : `Removed leftover output of scope ${folder} and synced guidance.`,
      ...plan.messages,
    ].join('\n')
  })
}

export function planScopeRemoval(
  context: ProjectContext,
  folder: string,
  knownScopes: string[],
  receipts: ScopeReceipts,
  destinations: DestinationPlan,
  writes: FileWrite[],
  messages: string[],
): void {
  const directory = destination(context, join(context.root, folder))
  hostDestination(context, join(directory, '.claude/CLAUDE.md'))
  const agents = join(directory, 'AGENTS.md')

  if (stat(directory)?.isDirectory()) {
    const destination = hostDestination(context, agents)
    const current = readBytes(destination)
    const bridges = claudeFiles(context, directory)
    const agentsFile = label(context, agents)

    // A checkout that never set up this scope, such as a fresh clone, has no
    // records for it. Atlas then deletes files that hold only its verified
    // output for this scope. With records, a file without its own record stays.
    const unrecorded = [agents, ...bridges].every(
      (path) => !Object.hasOwn(receipts, label(context, path)),
    )

    // The bridge imports AGENTS.md, so it stays while AGENTS.md stays.
    let agentsKept = current !== undefined

    if (current !== undefined) {
      const file = agentsFile
      const receipt = receipts[file]
      const identity = fileIdentity(destination)
      const recorded = receipt?.identity === identity ? receipt : undefined
      const foreign = foreignSection(current, folder)

      if (foreign !== undefined) {
        // A section rendered for another scope or for the root, such as a
        // file copied from api/ into web/, is not this scope's output.
        messages.push(`Kept ${file} because its Atlas section ${foreign}.`)
      } else {
        const sectionRemoved = removeScopedSection(
          current,
          file,
          folder,
          recorded?.insertion,
        )

        // removeScopedSection verified the section's checksum, so a file with
        // nothing else holds only generated output.
        const generatedOnly =
          !sectionRemoved.equals(current) &&
          sectionRemoved.toString('utf8').trim() === ''

        const value =
          (recorded?.created && sectionRemoved.length === 0) ||
          (unrecorded && generatedOnly)
            ? undefined
            : !recorded && generatedOnly
              ? current
              : sectionRemoved

        if (value !== current) {
          destinations.add(agents, destination)

          writes.push({
            path: agents,
            destination,
            file,
            current,
            value,
            folder,
            removeIdentity: value === undefined ? identity : undefined,
          })
        }

        agentsKept = value !== undefined

        messages.push(
          value === undefined
            ? `Deleted ${file}.`
            : value === current && generatedOnly
              ? `${file}: no creation record on this machine; kept.`
              : `Kept ${file} with authored content.`,
        )
      }
    }

    for (const path of bridges) {
      const file = label(context, path)
      const destination = hostDestination(context, path)
      const current = readBytes(destination)
      const receipt = receipts[file]

      const recorded =
        receipt?.identity === fileIdentity(destination) ? receipt : undefined

      const generated = current?.equals(Buffer.from(scopeClaudeBridge))

      // Atlas deletes the bridge only when the AGENTS.md it imports goes in
      // this removal or is already absent. Then a recorded bridge goes, and
      // without records an exact generated bridge goes.
      const removable =
        generated && !agentsKept && (recorded?.created || unrecorded)

      if (removable) {
        destinations.add(path, destination)

        writes.push({
          path,
          destination,
          file,
          current,
          value: undefined,
          folder,
          removeIdentity: recorded?.identity ?? fileIdentity(destination),
        })

        messages.push(`Deleted ${file}.`)
      } else if (generated && agentsKept) {
        messages.push(
          `Kept ${file} because Atlas kept ${agentsFile}, which it imports.`,
        )
      } else if (generated && !recorded) {
        messages.push(`${file}: no creation record on this machine; kept.`)
      } else {
        messages.push(`Kept ${file} with authored content.`)
      }
    }
  }

  const rules = `.atlas/scopes/${folder}`

  if (scopeRules(context.root, folder, knownScopes).length)
    messages.push(`Kept authored rules in ${rules}.`)
}

export function readScopeReceipts(path?: string): ScopeReceipts {
  if (path === undefined) return Object.create(null)

  const raw = readOptional(path)
  const parsed = raw === undefined ? {} : JSON.parse(raw)

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`Invalid scope ownership records in ${portablePath(path)}.`)

  for (const receipt of Object.values(parsed) as ScopeReceipt[]) {
    if (
      !receipt ||
      !/^[a-f0-9]{64}$/.test(receipt.identity) ||
      typeof receipt.created !== 'boolean'
    ) {
      throw new Error(
        `Invalid scope ownership record in ${portablePath(path)}.`,
      )
    }

    const { insertion } = receipt

    if (
      insertion !== undefined &&
      (!insertion ||
        !/^[a-f0-9]{64}$/.test(insertion.prefix) ||
        !/^(?:\r?\n){0,2}$/.test(insertion.gap) ||
        !/^(?:\r?\n)$/.test(insertion.newline))
    ) {
      throw new Error(
        `Invalid scope insertion record in ${portablePath(path)}.`,
      )
    }
  }

  return Object.assign(Object.create(null), parsed)
}
