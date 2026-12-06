import { SkillLineEndingError } from '../checkout-line-endings.ts'
import { routePlanCause } from '../route-plan-error.ts'
import {
  AtlasError,
  errorMessage,
  isProgrammingError,
  suggest,
} from '../../errors/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import { DestinationPlan } from '../../files/index.ts'
import {
  mark,
  scopedCommandParts,
  toned,
  type CommandScope,
  type OnProgress,
  type OutputLine,
} from '../../output/index.ts'
import { scopeDirectory, skillResources } from '../routes.ts'
import { personalManifest } from '../sources.ts'
import {
  SkillState,
  matchingPin,
  migrateSkillState,
  selectionDigest,
} from '../state/index.ts'
import { snapshot } from '../transactions/index.ts'
import { matchingCopy } from '../resources.ts'
import { pinnedFiles, SkillLocalEdits } from '../ownership.ts'
import { SourceFolders } from '../source-holders.ts'
import { checkAdoptedUpdate } from './in-place.ts'
import { prepareInstall } from './prepare.ts'
import { previewInstall, publishInstall, withManifestLock } from './install.ts'

export function updateSkills(
  root: string,
  options: CommandScope & {
    names: readonly string[]
    ref: string | undefined
    dryRun: boolean | undefined
    home: string | undefined
    onProgress: OnProgress | undefined
  },
  report: (lines: OutputLine[]) => void,
): Promise<void> {
  const scope = scopeDirectory(root, options.scope, options.home)
  const user = options.scope === 'user'
  const ledger = new SkillState(scope, options.scope)

  const refresh = async () => {
    const profile = user && personalManifest(scope).manifest !== undefined

    const state = migrateSkillState(
      ledger.read(),
      user ? scope : undefined,
      profile,
    )

    const selections = new Map(Object.entries(state.selections))

    const names =
      options.names.length > 0
        ? [...new Set(options.names)]
        : [...selections.keys()]

    const requested = names.map((name) => {
      const selection = selections.get(name)

      if (selection === undefined)
        throw new AtlasError(
          'skill-update-unselected',
          `Skill "${name}" is not selected.`,
          {
            suggestions: suggest(name, selections.keys()),
            next: [
              [
                'Run ',
                ...scopedCommandParts('atlas skill list', options.flags),
                ' to list selections.',
              ],
            ],
          },
        )

      return {
        name,
        selection,
        direct: selection.request.startsWith('https://'),
      }
    })

    const direct = requested.filter((entry) => entry.direct)

    if (options.ref !== undefined && direct.length === 0)
      throw new AtlasError(
        'skill-update-ref-unused',
        '--ref applies to direct GitHub skills.',
      )

    const explicit = options.names.length > 0

    const skipped = requested.filter(
      (entry) => entry.direct && !options.ref && !explicit,
    )

    const targets = requested.filter((entry) => !skipped.includes(entry))

    const failures: string[] = []
    const lineEndings: SkillLineEndingError[] = []
    const loadedSources = new SourceFolders()
    const preparedTargets = []
    const ready = []
    const destinations = new DestinationPlan(scope)

    for (const { name, selection, direct } of targets) {
      try {
        if (direct && !options.ref)
          throw new Error('Pass --ref to refresh a direct GitHub skill.')

        const installOptions = {
          scope: options.scope,
          flags: options.flags,
          home: options.home,
          dryRun: options.dryRun,
          onProgress: options.onProgress,
          projectRoot: root,
          name: selection.name,
          path: selection.path,
          hosts: selection.hosts.length > 0 ? selection.hosts : undefined,
          ref: direct ? options.ref : undefined,
        }

        const prepared = await prepareInstall(
          root,
          selection.request,
          installOptions,
          scope,
          ledger,
          {
            name,
            selection,
            source: Object.hasOwn(state.pins, name)
              ? state.pins[name]?.source
              : undefined,
            loadedSources,
          },
        )

        preparedTargets.push({ name, selection, installOptions, prepared })
      } catch (error) {
        checkGithubInterrupt()

        if (isProgrammingError(error)) throw error

        preparedTargets.push({ name, error })
      }
    }

    // A copy can hold a source that a later skill in the batch just loaded.
    // Finish loading the batch before any target plan can suggest deleting it.
    for (const target of preparedTargets) {
      const { name } = target

      try {
        if ('error' in target) throw target.error

        const { prepared, selection, installOptions } = target
        const planned = prepared.plan()

        for (const item of planned.install.items) {
          if (
            item.action !== 'update' ||
            !item.adopted ||
            item.expected === undefined
          )
            continue

          const recovery = planned.recoveries.find(
            ({ route }) => route.destination === item.destination,
          )

          const existing = recovery?.backup ?? item.destination

          const settled = recovery?.resume
            ? recovery.transaction.publication
            : undefined

          const previous =
            settled?.tree ??
            snapshot(
              existing,
              matchingCopy(
                existing,
                item.expected.sha256,
                'installed',
                user,
                () => pinnedFiles(scope, item.expected),
              ),
            )

          checkAdoptedUpdate(
            existing,
            previous,
            skillResources(planned.chosen.files),
          )
        }

        for (const { requested, destination } of [
          ...planned.install.items,
          ...planned.install.obsolete,
        ])
          destinations.add(requested, destination)

        ready.push({ name, selection, installOptions, prepared, planned })
      } catch (error) {
        checkGithubInterrupt()

        if (isProgrammingError(error)) throw error

        const cause = routePlanCause(error)

        if (cause instanceof SkillLineEndingError) {
          lineEndings.push(cause)

          continue
        }

        failures.push(
          error instanceof SkillLocalEdits
            ? error.message
            : `${name}. ${errorMessage(error)}`,
        )
      }
    }

    const skipLines = skipped.map(({ name }) =>
      toned(
        'info',
        `Skipped ${name}. Pass --ref to refresh a direct GitHub skill.`,
      ),
    )

    if (skipLines.length > 0) report(skipLines)

    if (failures.length > 0 || lineEndings.length > 0) {
      const untouched = ready.map(({ name }) => name)
      const [single] = lineEndings

      if (single && failures.length === 0 && lineEndings.length === 1)
        throw new SkillLineEndingError(single.code, single.what, {
          why: single.why,
          next: single.next,
          details: untouched.length
            ? [`No update attempted for ${untouched.join(', ')}.`]
            : [],
        })

      failures.push(...lineEndings.map((error) => error.recoveryText()))

      throw new AtlasError('skill-update-refused', 'Skill update refused.', {
        details:
          untouched.length === 0
            ? failures
            : [...failures, `No update attempted for ${untouched.join(', ')}.`],
      })
    }

    if (names.length === 0) report([toned('info', 'No skills selected.')])

    const batch = { state, recovered: new Set<string>() }

    for (const {
      name,
      selection,
      installOptions,
      prepared,
      planned,
    } of ready) {
      const { install, recoveries, chosen } = planned
      const pin = matchingPin(state, name, selection)

      const current =
        pin?.source === chosen.source &&
        pin.revision === chosen.revision &&
        pin.sha256 === prepared.sha256 &&
        pin.selection === selectionDigest(planned.selection) &&
        recoveries.length === 0 &&
        install.obsolete.length === 0 &&
        install.items.every(({ action }) => action === 'current')

      if (current) {
        report([
          toned('info', [mark('skill', name), ' is current.']),
          ...install.summary.filter(
            (line) =>
              typeof line === 'object' &&
              'tone' in line &&
              line.tone === 'warning',
          ),
        ])
      } else {
        const lines = options.dryRun
          ? previewInstall(planned, installOptions)
          : publishInstall(
              scope,
              ledger,
              installOptions,
              prepared,
              planned,
              undefined,
              undefined,
              batch,
            )

        report([
          toned('info', [
            options.dryRun ? 'Would refresh ' : 'Refreshed ',
            mark('skill', name),
            '.',
          ]),
          ...lines,
        ])
      }
    }
  }

  return options.dryRun
    ? refresh()
    : withManifestLock(scope, user, (warned) =>
        ledger.withWrite(options.flags, warned, refresh),
      )
}
