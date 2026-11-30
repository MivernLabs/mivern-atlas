import { AtlasError, suggest } from '../errors/index.ts'
import { bundledDescriptors } from '../../packs/catalog.generated.ts'
import {
  materializeDescriptor,
  parseDescriptor,
  type Pack,
} from './descriptor.ts'

export { bundledSkills } from '../../packs/catalog.generated.ts'

const packs = bundledDescriptors.map(({ label, descriptor, instructions }) => {
  const texts: Readonly<Record<string, string>> = instructions

  return materializeDescriptor(
    parseDescriptor(JSON.stringify(descriptor), label),
    (path) => {
      const text = texts[path]

      if (text === undefined)
        throw new Error(`Bundled resource ${path} is missing from ${label}.`)

      return text
    },
  )
})

const packNames: readonly string[] = [...new Set(packs.map(({ name }) => name))]

export { packNames as bundledPackNames }

export function resolvePack(name: string, version?: string): Pack {
  const candidates = packs.filter((candidate) => candidate.name === name)

  if (version === undefined && !candidates.length) {
    throw new AtlasError('unknown-pack', `Unknown pack "${name}".`, {
      suggestions: suggest(name, packNames),
      diagnosticMessage: `Unknown pack "${name}". Available: ${packNames.join(', ')}.`,
      next: [
        `Choose from the ${packNames.length} bundled packs at https://docs.mivern.ai/atlas/packs.`,
      ],
    })
  }

  // A pinned version keeps the build-specific diagnostic even when no version
  // of the pack is bundled, because the pin names a release this build lacks.
  const pack =
    version === undefined
      ? candidates.sort((a, b) => Bun.semver.order(b.version, a.version))[0]
      : candidates.find((candidate) => candidate.version === version)

  if (!pack) {
    throw new Error(
      `Pack ${name}@${version} is unavailable in this Atlas build. Use a build that includes the pin.`,
    )
  }

  return pack
}

export function latestBundledPacks(): Pack[] {
  return packNames.map((name) => resolvePack(name))
}

export function bundledPackVersions(name: string): string[] {
  return packs
    .filter((candidate) => candidate.name === name)
    .map(({ version }) => version)
    .sort((a, b) => Bun.semver.order(b, a))
}
