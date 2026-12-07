import type * as Yaml from 'yaml'
import { isProgrammingError } from '../../errors/index.ts'
import { parseYamlConfig } from './entry.ts'

// The names under `section` that serde_yaml 0.9.34 reads as strings. Goose
// skips an extension whose key resolves to anything else, so only these
// names can merge into an entry Atlas manages.
function stringKeys(
  yaml: typeof Yaml,
  doc: Yaml.Document.Parsed,
  section: string,
): ReadonlySet<string> {
  const names = new Set<string>()
  const root = doc.contents

  if (!yaml.isMap(root)) return names

  const entries = root.items.find(
    (pair) => yaml.isScalar(pair.key) && pair.key.value === section,
  )?.value

  if (!yaml.isMap(entries)) return names

  for (const { key } of entries.items) {
    if (!yaml.isScalar(key)) continue

    const plain = key.type === 'PLAIN' && key.tag === undefined

    if (plain && typeof key.source === 'string') {
      if (plainResolvesToString(key.source)) names.add(key.source)
    } else if (typeof key.value === 'string') names.add(key.value)
  }

  return names
}

// serde_yaml `visit_untagged_scalar` (de.rs:1118-1146 at 0.9.34): null,
// then bool, then integer, then a finite float. Anything else is a string.
function plainResolvesToString(value: string): boolean {
  if (nullWords.has(value) || boolWords.has(value)) return false
  if (isInteger(value)) return false

  return digitsButNotNumber(value) || !isFloat(value)
}

const nullWords = new Set(['', 'null', 'Null', 'NULL', '~'])
const boolWords = new Set(['true', 'True', 'TRUE', 'false', 'False', 'FALSE'])

const radixDigits = {
  2: /^[01]+$/,
  8: /^[0-7]+$/,
  10: /^\d+$/,
  16: /^[\da-f]+$/i,
}

const maxUnsigned = 2n ** 128n - 1n
const minNegative = -(2n ** 127n)

// parse_unsigned_int and parse_negative_int (de.rs:940-976 and
// 1038-1064), with u128 and i128 as the widest types visit_int tries.
function isInteger(value: string): boolean {
  const unpositive = value.startsWith('+') ? value.slice(1) : value

  for (const [prefix, radix] of radixPrefixes) {
    const rest = unpositive.startsWith(prefix)
      ? unpositive.slice(prefix.length)
      : undefined

    if (rest !== undefined && inRange(rest, radix, false)) return true

    const negative = value.startsWith(`-${prefix}`)
      ? value.slice(prefix.length + 1)
      : undefined

    if (negative !== undefined && inRange(negative, radix, true)) return true
  }

  if (digitsButNotNumber(value)) return false

  return (
    (!/^[+-]/.test(unpositive) && inRange(unpositive, 10, false)) ||
    (value.startsWith('-') && inRange(value.slice(1), 10, true))
  )
}

const radixPrefixes = [
  ['0x', 16],
  ['0o', 8],
  ['0b', 2],
] as const

function inRange(digits: string, radix: 2 | 8 | 10 | 16, negative: boolean) {
  if (!radixDigits[radix].test(digits)) return false

  const prefix =
    radix === 16 ? '0x' : radix === 8 ? '0o' : radix === 2 ? '0b' : ''

  const magnitude = BigInt(prefix + digits)

  return negative ? -magnitude >= minNegative : magnitude <= maxUnsigned
}

// digits_but_not_number (de.rs:1092-1097): leading zeros make a string.
function digitsButNotNumber(value: string): boolean {
  const unsigned = value.replace(/^[+-]/, '')

  return unsigned.length > 1 && /^0\d+$/.test(unsigned)
}

// parse_f64 (de.rs:1066-1090) with Rust's f64 grammar. Rust also parses
// `inf`, `nan` and out-of-range numbers, but serde_yaml keeps only finite
// values apart from its own .inf and .nan spellings.
function isFloat(value: string): boolean {
  const signed = value.startsWith('+')
  const unpositive = signed ? value.slice(1) : value

  if (signed && /^[+-]/.test(unpositive)) return false
  if (['.inf', '.Inf', '.INF'].includes(unpositive)) return true
  if (['-.inf', '-.Inf', '-.INF', '.nan', '.NaN', '.NAN'].includes(value))
    return true

  return (
    /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(unpositive) &&
    Number.isFinite(Number(unpositive))
  )
}

// The string keys under `section` in YAML text, or undefined when the text
// is not one valid YAML document.
export function yamlStringKeys(
  text: string,
  section: string,
): ReadonlySet<string> | undefined {
  const failed = () => new Error('Invalid YAML.')

  try {
    const { parsed } = parseYamlConfig(text, {
      invalid: failed,
      unloadable: failed,
    })

    return stringKeys(parsed.yaml, parsed.doc, section)
  } catch (error) {
    if (isProgrammingError(error)) throw error
  }
}
