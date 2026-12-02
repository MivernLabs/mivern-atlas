import { join } from 'node:path'
import { AtlasError, suggest } from '../../errors/index.ts'
import { mark, toned, type OutputLine } from '../../output/index.ts'
import {
  type GuidanceTarget,
  renderGuidance,
  scopeRules,
  removeScopedSection,
  scopeClaudeBridge,
} from '../../guidance/index.ts'
import {
  stat,
  type DestinationPlan,
  readBytes,
  fileIdentity,
  unprintablePathReason,
} from '../../files/index.ts'
import { validateScopePath } from '../../manifest/index.ts'
import {
  type ProjectContext,
  destination,
  label,
  scopeRemoveCommand,
} from '../context.ts'
import {
  readManifest,
  manifestLocation,
  manifestForWrite,
} from '../manifest-file.ts'
import { withUpgradeLock } from '../write-lock.ts'
import { readLock } from '../lockfile.ts'
import { resolveSelections } from '../selection.ts'
import { writePlan, type FileWrite } from '../write-plan.ts'
import { hostDestination, claudeFiles } from '../host-targets.ts'
import { type ToggleGroup } from '../toggles/index.ts'
import { scopedSection, foreignSection } from './output.ts'
import { type ScopeReceipts } from './receipts.ts'

export function unknownScopeError(
  folder: string,
  configured: readonly string[],
): AtlasError {
  return new AtlasError('unknown-scope', `Unknown scope "${folder}".`, {
    suggestions: suggest(folder, configured),
    next: [['Run ', mark('command', 'atlas scope list'), ' to list scopes.']],
  })
}

export function validateScopeSpelling(
  folder: string,
  configured: readonly string[],
): void {
  const alternative = configured.find(
    (path) => path !== folder && path.toLowerCase() === folder.toLowerCase(),
  )

  if (alternative !== undefined)
    throw new Error(
      `Scope "${folder}" differs only in case from "${alternative}". Use "${alternative}".`,
    )
}

export function scopeDirectory(
  context: ProjectContext,
  folder: string,
  configured: readonly string[] = [],
  platform: NodeJS.Platform = process.platform,
): string {
  const directory = destination(context, join(context.root, folder))

  if (!stat(directory)?.isDirectory()) {
    const command = scopeRemoveCommand(folder, platform)

    throw new AtlasError(
      'missing-scope-directory',
      `Scope directory "${folder}" does not exist or is not a directory.`,
      {
        suggestions: suggest(folder, configured),
        next: [
          command === undefined
            ? `Create it. ${unprintablePathReason(platform)}`
            : ['Create it or run ', mark('command', command), '.'],
        ],
      },
    )
  }

  return directory
}

export function scopeTarget(
  context: ProjectContext,
  folder: string,
  group: ToggleGroup | undefined,
  nestedScopes?: string[],
): GuidanceTarget {
  const directory = scopeDirectory(context, folder)
  const path = join(directory, 'AGENTS.md')

  return {
    path,
    file: label(context, path),
    folder,
    section: group
      ? renderGuidance(context.root, group.packs, 'project', {
          folder,
          nestedScopes,
          toggles: group.toggles,
        })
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

export function listScopes(context: ProjectContext): OutputLine[] {
  validateProjectScope(context)
  const manifest = readManifest(context, manifestLocation(context))
  const scopes = Object.entries(manifest.scopes ?? {})

  if (scopes.length === 0) return ['No per-path scopes configured.']

  const folders = scopes.map(([folder]) => folder)

  return scopes.flatMap<OutputLine>(([folder, { packs }]) => {
    const selected = Object.entries(packs).map(([name, pin]) =>
      mark('pack', `${name}@${typeof pin === 'string' ? pin : pin.version}`),
    )

    const rules = scopeRules(context.root, folder, folders).map(
      ({ file }) => file,
    )

    return [
      [mark('path', folder)],
      [
        '  Packs: ',
        ...(selected.length
          ? selected.flatMap((part, index) => (index ? [', ', part] : [part]))
          : ['none']),
      ],
      [
        '  Rules: ',
        ...(rules.length
          ? rules.flatMap((file, index) =>
              index ? [', ', mark('path', file)] : [mark('path', file)],
            )
          : ['none']),
      ],
    ]
  })
}

export function removeScope(
  context: ProjectContext,
  folder: string,
): Promise<OutputLine[]> {
  validateProjectScope(context, folder)

  return withUpgradeLock(context, async (skillPaths) => {
    const location = manifestLocation(context)
    const { scopes = {}, ...manifest } = manifestForWrite(context, location)

    const known = Object.hasOwn(scopes, folder)

    // A folder that a removed scope left managed output in can be cleaned
    // the same way.
    if (!known && scopedSection(context, folder) === undefined)
      throw new AtlasError('unknown-scope', `Unknown scope "${folder}".`, {
        suggestions: suggest(folder, Object.keys(scopes)),
        next: [['Run ', mark('command', 'atlas scope list'), '.']],
      })

    delete scopes[folder]

    const next =
      Object.keys(scopes).length > 0 ? { ...manifest, scopes } : manifest

    const resolved = await resolveSelections(context, next, readLock(context))

    const plan = writePlan(context, location, next, resolved, {
      writeManifest: true,
      removeFolder: folder,
      skillPaths: skillPaths(),
    })

    plan.apply(context.beforeGuidanceRename)

    return [
      toned('success', [
        mark('verb', 'Removed'),
        known ? ' scope ' : ' leftover output of scope ',
        mark('path', folder),
        ' and synced guidance.',
      ]),
      ...plan.messages,
    ]
  })
}

export function planScopeRemoval(
  context: ProjectContext,
  folder: string,
  knownScopes: string[],
  receipts: ScopeReceipts,
  destinations: DestinationPlan,
  writes: FileWrite[],
  messages: OutputLine[],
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
        messages.push(
          toned('warning', [
            mark('verb', 'Kept'),
            ' ',
            mark('path', file),
            ` because its Atlas section ${foreign}.`,
          ]),
        )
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
            ? toned('success', [
                mark('verb', 'Deleted'),
                ' ',
                mark('path', file),
                '.',
              ])
            : value === current && generatedOnly
              ? toned('warning', [
                  mark('path', file),
                  ': no creation record on this machine; kept.',
                ])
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

        messages.push(
          toned('success', [
            mark('verb', 'Deleted'),
            ' ',
            mark('path', file),
            '.',
          ]),
        )
      } else if (generated && agentsKept) {
        messages.push(
          `Kept ${file} because Atlas kept ${agentsFile}, which it imports.`,
        )
      } else if (generated && !recorded) {
        messages.push(
          toned('warning', [
            mark('path', file),
            ': no creation record on this machine; kept.',
          ]),
        )
      } else {
        messages.push(`Kept ${file} with authored content.`)
      }
    }
  }

  const rules = `.atlas/scopes/${folder}`

  if (scopeRules(context.root, folder, knownScopes).length)
    messages.push(`Kept authored rules in ${rules}.`)
}
