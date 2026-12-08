import type * as Yaml from 'yaml'
import { isProgrammingError } from '../../errors/index.ts'
import { parseYamlConfig } from './entry.ts'

// The names under `section` that serde_yaml 0.9.34 reads as strings. Goose
// skips an extension whose key resolves to anything else, so only these
// names can merge into an entry Atlas manages. serde_yaml follows aliases,
// so Atlas reads an alias as the node its anchor marks.
function stringKeys(
  yaml: typeof Yaml,
  doc: Yaml.Document.Parsed,
  section: string,
): ReadonlySet<string> {
  const names = new Set<string>()
  const root = doc.contents

  const resolved = (node: unknown) =>
    yaml.isAlias(node) ? node.resolve(doc) : node

  if (!yaml.isMap(root)) return names

  const entries = resolved(
    root.items.find((pair) => stringKey(yaml, resolved(pair.key)) === section)
      ?.value,
  )

  if (!yaml.isMap(entries)) return names

  for (const { key } of entries.items) {
    const name = stringKey(yaml, resolved(key))

    if (name !== undefined) names.add(name)
  }

  return names
}

function stringKey(yaml: typeof Yaml, key: unknown): string | undefined {
  if (!yaml.isScalar(key)) return

  // serde_yaml reads a plain key with a local `!` tag as its untagged value
  // (de.rs:892-896), so `!foo 123` is a number, not a string.
  const plain =
    key.type === 'PLAIN' && (key.tag === undefined || key.tag.startsWith('!'))

  if (plain && typeof key.source === 'string')
    return plainResolvesToString(key.source) ? key.source : undefined

  if (typeof key.value === 'string') return key.value
}

// serde_yaml::Value has no 128-bit numbers. Its ValueVisitor
// (value/de.rs:20-60) lacks visit_u128 and visit_i128, so serde's default
// rejects an integer that fits only u128 or i128 (de.rs:1109-1114), and the
// whole document fails to load. Goose then skips that config file (goose
// base.rs:308-310 and 529-552). serde_yaml reads a plain scalar with no tag
// or a local `!` tag as an untagged scalar (de.rs:892-896 and 1224-1232).
// It reads any scalar tagged !!int with visit_int and rejects one that is
// not a 64-bit integer (de.rs:877-881). Other tags load as strings.
function hasUnloadableInteger(
  yaml: typeof Yaml,
  doc: Yaml.Document.Parsed,
): boolean {
  let found = false

  yaml.visit(doc, {
    Scalar(_key, node) {
      if (typeof node.source !== 'string') return

      const value = integer(node.source)
      const wide = value !== undefined && (value > maxU64 || value < minI64)

      const untagged =
        node.type === 'PLAIN' &&
        (node.tag === undefined || node.tag.startsWith('!'))

      const unloadable =
        node.tag === intTag ? value === undefined || wide : untagged && wide

      if (unloadable) {
        found = true

        return yaml.visit.BREAK
      }
    },
  })

  return found
}

const intTag = 'tag:yaml.org,2002:int'

// serde_yaml `visit_untagged_scalar` (de.rs:1118-1146 at 0.9.34): null,
// then bool, then integer, then a finite float. Anything else is a string.
function plainResolvesToString(value: string): boolean {
  if (nullWords.has(value) || boolWords.has(value)) return false
  if (integer(value) !== undefined) return false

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
const maxU64 = 2n ** 64n - 1n
const minI64 = -(2n ** 63n)

// parse_unsigned_int and parse_negative_int (de.rs:940-976 and
// 1038-1064), with u128 and i128 as the widest types visit_int tries.
function integer(value: string): bigint | undefined {
  const unpositive = value.startsWith('+') ? value.slice(1) : value

  for (const [prefix, radix] of radixPrefixes) {
    if (unpositive.startsWith(prefix))
      return bounded(unpositive.slice(prefix.length), radix, 1n)

    if (value.startsWith(`-${prefix}`))
      return bounded(value.slice(prefix.length + 1), radix, -1n)
  }

  if (digitsButNotNumber(value)) return

  if (!/^[+-]/.test(unpositive)) return bounded(unpositive, 10, 1n)
  if (value.startsWith('-')) return bounded(value.slice(1), 10, -1n)
}

const radixPrefixes = [
  ['0x', 16],
  ['0o', 8],
  ['0b', 2],
] as const

const radixMarks = { 2: '0b', 8: '0o', 10: '', 16: '0x' }

function bounded(
  digits: string,
  radix: 2 | 8 | 10 | 16,
  sign: 1n | -1n,
): bigint | undefined {
  if (!radixDigits[radix].test(digits)) return

  const value = sign * BigInt(radixMarks[radix] + digits)

  return value <= maxUnsigned && value >= minNegative ? value : undefined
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

    if (hasUnloadableInteger(parsed.yaml, parsed.doc)) return

    return stringKeys(parsed.yaml, parsed.doc, section)
  } catch (error) {
    if (isProgrammingError(error)) throw error
  }
}
