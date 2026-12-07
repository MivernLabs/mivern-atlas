import { dirname, join } from 'node:path'
import { escapeHidden } from '../../guidance/index.ts'
import { guidanceLimits, userHome } from '../../hosts/index.ts'
import { type Diagnostic, diagnostic, mark } from '../../output/index.ts'
import {
  type ProjectContext,
  label,
  scopeFlags,
  scopedStep,
} from '../context.ts'
import { legacyGuidance } from '../legacy-guidance.ts'
import { errorMessage, isProgrammingError } from '../../errors/index.ts'
import {
  type GuidanceTarget,
  GuidanceEditError,
  hasLegacyLink,
  planGuidance,
  sectionLocation,
} from '../../guidance/index.ts'
import { readBytes, stat } from '../../files/index.ts'
import {
  hostDestination,
  claudeFiles,
  claudeImportsAgents,
} from '../host-targets.ts'
import { codexGuidanceChain, guidanceBudget } from '../guidance-budgets.ts'
import { codexDiscovery, type CodexDiscovery } from '../guidance-discovery.ts'
import { guidanceReader } from '../guidance-read.ts'
import { type SyncStops } from './sync-stops.ts'

type TargetCheck = (
  target: GuidanceTarget,
  checkSection: boolean,
) => Diagnostic[]

export function guidanceTargetCheck(
  context: ProjectContext,
  stops: SyncStops,
): TargetCheck {
  const read = guidanceReader((path) => label(context, path))
  let discovery: CodexDiscovery | undefined
  let reported = 0

  return (target, checkSection) =>
    checkTarget(context, target, checkSection, stops, (directory) => {
      const home = context.homeOverride
      discovery ??= codexDiscovery(userHome(home), home, read.report)
      const chain = codexGuidanceChain(context, { directory, read, discovery })
      const diagnostics = chain.diagnostics.slice(reported)
      reported = chain.diagnostics.length

      return { ...chain, diagnostics }
    })
}

// Sync's guidance plan stops on a guidance file it cannot read or that has
// edits in its Atlas section. stops records that file for when doctor cannot
// run sync's plan.
function checkTarget(
  context: ProjectContext,
  target: GuidanceTarget,
  checkSection: boolean,
  stops: SyncStops,
  inspectCodex: (directory: string) => ReturnType<typeof codexGuidanceChain>,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  try {
    const current = readBytes(
      hostDestination(context, target.path, { boundary: target.boundary }),
    )

    let blankOverride: string | undefined

    if (context.scope === 'project') {
      const bytes = current?.length ?? 0

      if (bytes > guidanceLimits.antigravity) {
        diagnostics.push(
          diagnostic(
            'warn',
            target.file,
            `${bytes} bytes exceeds Antigravity's ${guidanceLimits.antigravity.toLocaleString('en-US')}-byte per-file limit. Antigravity truncates the file.`,
          ),
        )
      }

      const chain = inspectCodex(dirname(target.path))

      const codex = guidanceBudget('codex', chain.files)
      for (const { path, message } of chain.diagnostics)
        diagnostics.push(diagnostic('warn', path, message))

      if (codex.bytes > codex.limit) {
        const paths = codex.files
          .map(({ path }) => escapeHidden(path))
          .join(' + ')

        diagnostics.push(
          diagnostic(
            'warn',
            target.file,
            `Codex guidance chain (${paths}) is ${codex.bytes} bytes and exceeds the ${codex.limit.toLocaleString('en-US')}-byte default budget.`,
          ),
        )
      }

      const override = label(
        context,
        join(dirname(target.path), 'AGENTS.override.md'),
      )

      if (
        codex.files.some(({ path, bytes }) => path === override && bytes === 0)
      )
        blankOverride = override

      if (target.folder === undefined && current && hasLegacyLink(current)) {
        diagnostics.push(
          diagnostic(
            'warn',
            target.file,
            'Remove the old link to .atlas/AGENTS.md. Atlas now renders guidance directly in AGENTS.md.',
          ),
        )
      }
    }

    if (checkSection) {
      const drift =
        planGuidance(target, current, {
          scope: context.scope,
          flags: scopeFlags(context),
        }) !== undefined

      if (blankOverride && current && sectionLocation(current, target.file)) {
        diagnostics.push(
          diagnostic('warn', blankOverride, [
            'Codex reads this blank override and skips the Atlas file ',
            mark('path', escapeHidden(target.file)),
            '.',
          ]),
        )
      }

      diagnostics.push(
        drift
          ? diagnostic(
              'fail',
              target.file,
              'Generated guidance is missing or stale.',
              ['Run ', ...scopedStep(context, 'atlas sync'), '.'],
            )
          : diagnostic(
              'ok',
              target.file,
              'Generated guidance matches the rules and pins.',
            ),
      )
    }
  } catch (error) {
    if (isProgrammingError(error)) throw error

    // Sync's guidance plan plans the root guidance before each scope.
    const stage =
      target.folder === undefined ? 'guidance-root' : 'guidance-targets'

    stops.stop(stage, target.file)

    diagnostics.push(
      error instanceof GuidanceEditError
        ? diagnostic('fail', target.file, error.problem, [
            'Move those edits into ',
            mark('path', error.rulePattern),
            ', then run ',
            ...scopedStep(context, 'atlas sync'),
            '. Sync replaces the section once the rules render the same text. To discard the edits instead, delete the lines from <!-- atlas:begin to <!-- atlas:end --> and run ',
            ...scopedStep(context, 'atlas sync'),
            '.',
          ])
        : diagnostic('fail', target.file, errorMessage(error)),
    )
  }

  return diagnostics
}

// stops is absent when init checks the files it wrote.
export function checkProjectFiles(
  context: ProjectContext,
  stops?: SyncStops,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const legacy = join(context.directory, 'AGENTS.md')

  if (stat(context.directory)?.isDirectory()) {
    try {
      if (legacyGuidance(context)) {
        diagnostics.push(
          diagnostic('warn', label(context, legacy), [
            'Run ',
            mark('command', 'atlas sync'),
            ' to move generated guidance into ',
            mark('path', 'AGENTS.md'),
            '.',
          ]),
        )
      }
    } catch (error) {
      if (isProgrammingError(error)) throw error

      // Sync's guidance plan stops on a legacy guidance file it cannot read.
      const message = errorMessage(error)
      stops?.stop('guidance-legacy', label(context, legacy), message)
      diagnostics.push(diagnostic('fail', label(context, legacy), message))
    }
  }

  return [...diagnostics, checkClaude(context, context.root)]
}

export function checkClaude(
  context: ProjectContext,
  directory: string,
): Diagnostic {
  const root = directory === context.root
  const agents = join(directory, 'AGENTS.md')
  const claude = join(directory, 'CLAUDE.md')

  try {
    const files = claudeFiles(context, directory)

    const bridge = files.find((path) => claudeImportsAgents(path, directory))

    return bridge
      ? diagnostic('ok', label(context, bridge), [
          'Imports ',
          root ? 'root ' : '',
          mark(
            'path',
            root ? 'AGENTS.md' : escapeHidden(label(context, agents)),
          ),
          '.',
        ])
      : diagnostic(
          'fail',
          label(context, files[0] ?? claude),
          `Add @AGENTS.md to ${root ? 'root CLAUDE.md' : label(context, claude)}, or @../AGENTS.md to ${label(context, join(directory, '.claude', 'CLAUDE.md'))}. Without an import, Claude Code reads AGENTS.md only when no CLAUDE.md exists.`,
        )
  } catch (error) {
    return diagnostic('fail', label(context, claude), errorMessage(error))
  }
}
