import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { mark, toned, type OutputLine } from '../output/index.ts'
import { stat, statForRead, createFile } from '../files/index.ts'
import { type Manifest, selectPack, manifestSchema } from '../manifest/index.ts'
import {
  personalRules,
  projectRules,
  rootClaudeBridge,
} from '../guidance/index.ts'
import { AtlasError, errorMessage } from '../errors/index.ts'
import { type ReadSkillPaths } from '../skills/index.ts'
import { type ProjectReport } from './report.ts'
import { type ProjectContext, destination } from './context.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import {
  hasDirectory,
  validateState,
  withUpgradeLock,
  previewSkillPaths,
} from './write-lock.ts'
import { resolveSelections } from './selection.ts'
import { claudeFiles, hostDestination } from './host-targets.ts'
import { planInitAttributes } from './init-attributes.ts'
import { writePlan } from './write-plan.ts'
import { checkProjectFiles } from './doctor/index.ts'

const initialized: OutputLine = toned('success', [
  mark('verb', 'Initialized'),
  ' Atlas.',
])

export type Scaffold = { name: string; path: string; value: string }

export async function initProject(
  context: ProjectContext,
): Promise<ProjectReport & { createdManifest: boolean }> {
  const prepare = async (readSkillPaths: ReadSkillPaths) => {
    const location = manifestLocation(context)
    const hasManifest = stat(location.path) !== undefined

    const packs: Manifest['packs'] =
      context.scope === 'user' || hasManifest
        ? {}
        : {
            core: (await selectPack(context.root, undefined, 'core')).pack
              .version,
          }

    const manifest: Manifest = hasManifest
      ? manifestForWrite(context, location)
      : { schema: manifestSchema, packs }

    const resolved = await resolveSelections(
      context,
      manifest,
      readLock(context),
    )

    const name = context.scope === 'user' ? 'personal.md' : 'project.md'
    const path = join(context.directory, 'rules', name)

    const scaffold = statForRead(path)
      ? undefined
      : {
          name,
          path,
          value: context.scope === 'user' ? personalRules : projectRules,
        }

    if (scaffold) destination(context, path)

    let bridge: Scaffold | undefined

    if (context.scope === 'project' && claudeFiles(context).length === 0) {
      hostDestination(context, join(context.root, '.claude', 'CLAUDE.md'))

      bridge = {
        name: 'CLAUDE.md',
        path: join(context.root, 'CLAUDE.md'),
        value: rootClaudeBridge,
      }
    }

    const options = {
      writeManifest: !hasManifest,
      skillPaths: readSkillPaths(),
      attributes: planInitAttributes(context, location),
    }

    const plan = writePlan(context, location, manifest, resolved, {
      ...options,
      scaffold,
      bridge,
    })

    return { location, manifest, resolved, options, plan, scaffold, bridge }
  }

  // This first plan only checks the setup before Atlas creates .atlas.
  if (!hasDirectory(context)) {
    await prepare(() => previewSkillPaths(context))
    validateState(context)
    mkdirSync(context.directory, { recursive: true })
  }

  return withUpgradeLock(context, async (skillPaths) => {
    const { location, manifest, resolved, options, plan, scaffold, bridge } =
      await prepare(skillPaths)

    if (!scaffold && !bridge) {
      plan.apply(context.beforeGuidanceRename)

      return {
        counts: plan.counts,
        createdManifest: options.writeManifest,
        lines: [initialized, ...plan.messages],
      }
    }

    const firstWrite = plan.writes[0]

    if (firstWrite) context.beforeGuidanceRename?.(firstWrite.path)

    try {
      validateState(context)

      if (scaffold)
        createFile(destination(context, scaffold.path), scaffold.value)

      if (
        bridge &&
        (claudeFiles(context).length > 0 ||
          !createFile(hostDestination(context, bridge.path), bridge.value))
      ) {
        const invalid = checkProjectFiles(context).some(
          ({ file, level }) =>
            level === 'fail' &&
            (file === 'CLAUDE.md' || file === '.claude/CLAUDE.md'),
        )

        if (invalid)
          throw new Error(
            'Claude instructions appeared without an @AGENTS.md import.',
          )
      }

      const replanned = writePlan(
        context,
        location,
        manifest,
        resolved,
        options,
      )

      replanned.apply()

      return {
        counts: replanned.counts,
        createdManifest: options.writeManifest,
        lines: [initialized, ...replanned.messages],
      }
    } catch (error) {
      throw unfinished(error)
    }
  })
}

// The error for a failure after init began to write. An Atlas error keeps
// its code, headline and next steps, which already name the fix and the
// rerun, and gains the note that init did not finish.
function unfinished(error: unknown): Error {
  if (!(error instanceof AtlasError))
    return new Error(
      `Could not finish initialization. Rerun atlas init. ${errorMessage(error)}`,
      { cause: error },
    )

  const kept = new AtlasError(error.code, error.what, {
    // A diagnostic message of its own stays. One that repeats the CLI text
    // takes the new text.
    diagnosticMessage:
      error.diagnosticMessage === error.message
        ? undefined
        : error.diagnosticMessage,
    why: [error.why, 'Atlas did not finish initialization.']
      .filter(Boolean)
      .join(' '),
    next: error.next,
    suggestions: error.suggestions,
  })

  kept.cause = error

  return kept
}
