import { caseFolding } from './case-folding.ts'

const codePoint = (hex: string) => String.fromCodePoint(parseInt(hex, 16))

const foldings = new Map(
  caseFolding
    .trim()
    .split(/\s+/)
    .map((entry) => {
      const [source, target] = entry.split(':')

      return [codePoint(source!), target!.split('+').map(codePoint).join('')]
    }),
)

const folded = new RegExp(`[${[...foldings.keys()].join('')}]`, 'gu')

// Apply Unicode default caseless matching after collapsing White_Space.
// U+FEFF is a format character, so remove it before collapsing whitespace.
export function sectionKey(heading: string): string {
  return heading
    .replaceAll('\ufeff', '')
    .replace(/\p{White_Space}+/gu, ' ')
    .trim()
    .normalize('NFD')
    .replace(folded, (char) => foldings.get(char)!)
    .normalize('NFD')
}
