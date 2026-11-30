// Full case folding pairs that lowercase alone misses, from Unicode
// CaseFolding.txt status F and C entries.
const foldings: Record<string, string> = {
  ß: 'ss',
  ς: 'σ',
  ſ: 's',
  µ: 'μ',
  ϐ: 'β',
  ϑ: 'θ',
  ϕ: 'φ',
  ϖ: 'π',
  ϰ: 'κ',
  ϱ: 'ρ',
  ϵ: 'ε',
  '\u0345': 'ι',
  '\u1fbe': 'ι',
  ﬀ: 'ff',
  ﬁ: 'fi',
  ﬂ: 'fl',
  ﬃ: 'ffi',
  ﬄ: 'ffl',
  ﬅ: 'st',
  ﬆ: 'st',
}

const folded = new RegExp(`[${Object.keys(foldings).join('')}]`, 'gu')

// Two headings name the same section when they match after canonical
// decomposition, collapsed whitespace and case folding. Lowercasing never
// merges letters that Unicode case folding keeps apart, such as dotless ı
// and I. Atlas adds the folding pairs above. Any other difference between
// lowercase and case folding keeps two headings apart, so a missed match
// warns instead of hiding a section.
export function sectionKey(heading: string): string {
  return heading
    .normalize('NFD')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
    .replace(folded, (char) => foldings[char]!)
    .normalize('NFD')
}
