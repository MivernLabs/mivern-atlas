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

export function resolvePack(name: string, version?: string): Pack {
  const candidates = packs.filter((candidate) => candidate.name === name)

  const pack =
    version === undefined
      ? candidates.sort((a, b) => Bun.semver.order(b.version, a.version))[0]
      : candidates.find((candidate) => candidate.version === version)

  if (!pack) {
    throw new Error(
      version === undefined
        ? `Unknown pack "${name}". Available: ${[...new Set(packs.map((entry) => entry.name))].join(', ')}.`
        : `Pack ${name}@${version} is unavailable in this Atlas build. Use a build that includes the pin.`,
    )
  }

  return pack
}
