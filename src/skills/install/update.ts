import { AtlasError, suggest } from '../../errors/index.ts'
import {
  mark,
  scopedCommandParts,
  toned,
  type CommandScope,
  type OnProgress,
  type OutputLine,
} from '../../output/index.ts'
import { scopeDirectory } from '../routes.ts'
import { personalManifest } from '../sources.ts'
import { SkillState, migrateSkillState } from '../state/index.ts'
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

    const { selections } = migrateSkillState(
      ledger.read(),
      user ? scope : undefined,
      profile,
    )

    const names =
      options.names.length > 0
        ? [...new Set(options.names)]
        : Object.keys(selections)

    for (const name of names) {
      if (!Object.hasOwn(selections, name))
        throw new AtlasError(
          'skill-update-unselected',
          `Skill "${name}" is not selected.`,
          {
            suggestions: suggest(name, Object.keys(selections)),
            next: [
              [
                'Run ',
                ...scopedCommandParts('atlas skill list', options.flags),
                ' to list selections.',
              ],
            ],
          },
        )
    }

    const direct = names.filter((name) =>
      selections[name]!.request.startsWith('https://'),
    )

    if (direct.length > 0 && !options.ref)
      throw new AtlasError(
        'skill-update-ref',
        `Pass --ref to update direct GitHub skills: ${direct.join(', ')}.`,
      )

    if (direct.length === 0 && options.ref !== undefined)
      throw new AtlasError(
        'skill-update-ref',
        '--ref applies to direct GitHub skills.',
      )

    if (names.length === 0) {
      report([toned('info', 'No skills selected.')])

      return
    }

    for (const name of names) {
      const selection = selections[name]!

      const installOptions = {
        scope: options.scope,
        flags: options.flags,
        home: options.home,
        dryRun: options.dryRun,
        onProgress: options.onProgress,
        name: selection.name,
        path: selection.path,
        hosts: selection.hosts.length > 0 ? selection.hosts : undefined,
        ref: direct.includes(name) ? options.ref : undefined,
      }

      const prepared = await prepareInstall(
        root,
        selection.request,
        installOptions,
        scope,
        ledger,
        { name, selection },
      )

      const planned = prepared.plan()
      const { install, recoveries, oldPin, chosen } = planned

      const current =
        oldPin?.revision === chosen.revision &&
        oldPin?.sha256 === prepared.sha256 &&
        recoveries.length === 0 &&
        install.obsolete.length === 0 &&
        install.items.every(({ action }) => action === 'current')

      const lines = options.dryRun
        ? previewInstall(planned, installOptions)
        : publishInstall(scope, ledger, installOptions, prepared, planned)

      if (current) {
        report([
          toned('info', [mark('skill', name), ' is current.']),
          ...lines.filter(
            (line) =>
              typeof line === 'object' &&
              'tone' in line &&
              line.tone === 'warning',
          ),
        ])
      } else {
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
