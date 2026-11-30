import { packToggles } from '../../guidance/index.ts'
import { type ProjectContext } from '../context.ts'
import { readLock } from '../lockfile.ts'
import { manifestLocation, readManifest } from '../manifest-file.ts'
import { selectPinnedPack } from '../selection.ts'
import { type Candidate } from './catalog.ts'

export async function ruleCandidates(
  context: ProjectContext,
  options: {
    path: string | undefined
    action: 'enable' | 'disable'
    pack: string | undefined
    prefix: string
  },
): Promise<Candidate[]> {
  const { path, action, pack, prefix } = options
  const manifest = readManifest(context, manifestLocation(context))
  const group = path === undefined ? manifest : manifest.scopes?.[path]

  if (!group) return []

  if (pack === undefined)
    return Object.keys(group.packs)
      .filter((name) => name.startsWith(prefix))
      .map((value) => ({ value }))

  if (!Object.hasOwn(group.packs, pack)) return []

  const entries = group.disabled?.[pack] ?? []

  const headings =
    action === 'enable'
      ? entries.map((entry) =>
          typeof entry === 'string' ? entry : entry.heading,
        )
      : await localHeadings()

  return [...new Set(headings)]
    .filter(
      (heading) =>
        heading.length > 0 && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(heading),
    )
    .map((value) => ({ value }))

  async function localHeadings(): Promise<string[]> {
    const { pack: selection } = await selectPinnedPack(
      context,
      manifest,
      pack!,
      {
        folder: path,
        lock: readLock(context),
        offline: true,
      },
    )

    return packToggles(selection.markdown, []).sections.map(
      ({ heading }) => heading,
    )
  }
}
