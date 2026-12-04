import { type Diagnostic, diagnostic, mark } from '../../output/index.ts'
import { type ProjectContext, scopeFlags } from '../context.ts'
import { type ManifestLocation } from '../manifest-file.ts'
import { unprintablePathReason, portablePath } from '../../files/index.ts'
import { type Manifest, isSplitSource } from '../../manifest/index.ts'
import {
  guidanceRoute,
  generated,
  duplicateSource,
  sourceDirectory,
  sourcePortability,
} from '../sources.ts'

// Warns about pack sources that name the same folder or will not move with
// the project, and names the folders a split source reads.
export function checkSources(
  context: ProjectContext,
  manifest: Manifest,
  location: ManifestLocation,
  platform: NodeJS.Platform,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
    const route = guidanceRoute(source)

    if (typeof route !== 'string' || !generated.test(alias)) continue

    for (const name of Object.keys(manifest.packs).filter((pack) =>
      pack.startsWith(`${alias}/`),
    )) {
      const twin = duplicateSource(
        manifest,
        alias,
        route,
        name.slice(alias.length + 1),
      )

      if (twin !== undefined && twin < alias) {
        const pack = name.slice(alias.length + 1)
        const flags = scopeFlags(context, platform)

        diagnostics.push(
          diagnostic('warn', location.label, [
            'Pack ',
            mark('pack', pack),
            ` is selected from both ${twin} and ${alias}, which name the same folder. `,
            ...(flags === undefined
              ? [
                  `Remove ${twin}/${pack} to keep one. ${unprintablePathReason(platform)}`,
                ]
              : [
                  'Run ',
                  mark('command', `atlas remove ${twin}/${pack}${flags}`),
                  ' to keep one.',
                ]),
          ]),
        )
      }
    }
  }

  // A split source stays visible: guidance and skills read different folders.
  for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
    if (!isSplitSource(source)) continue

    diagnostics.push(
      diagnostic('info', location.label, [
        `Source ${alias} reads guidance packs from `,
        mark(
          'path',
          portablePath(sourceDirectory(context, manifest, source.guidance)),
        ),
        ' and skills from ',
        mark(
          'path',
          portablePath(sourceDirectory(context, manifest, source.skills)),
        ),
        '.',
      ]),
    )
  }

  for (const [alias, source] of Object.entries(manifest.sources ?? {})) {
    const note = sourcePortability(context, manifest, alias, source)

    if (note) diagnostics.push(diagnostic('warn', location.label, note))
  }

  return diagnostics
}
