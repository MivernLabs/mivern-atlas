import type * as Yaml from 'yaml'

// Writes every string value as a double-quoted scalar, and every key that
// is not a plain identifier. A plain scalar such as 0b101, true or 1e3 can
// load as a number or a boolean. Quoted strings also keep newlines exact.
export function yamlBlock(
  yaml: typeof Yaml,
  data: unknown,
  {
    indent,
    eol,
    quotedKey = false,
  }: {
    readonly indent: string
    readonly eol: string
    readonly quotedKey?: boolean
  },
): string {
  const doc = new yaml.Document(data)

  yaml.visit(doc, {
    Scalar(key, node) {
      if (typeof node.value !== 'string') return
      if (key !== 'key' || !plainKey(node.value)) node.type = 'QUOTE_DOUBLE'
    },
  })

  const top = yaml.isMap(doc.contents) ? doc.contents.items[0] : undefined

  if (quotedKey && yaml.isScalar(top?.key)) top.key.type = 'QUOTE_DOUBLE'

  const lines = escapeRawControls(doc.toString({ lineWidth: 0 }))
    .replace(/\n$/, '')
    .split('\n')

  return lines.map((line) => indent + line + eol).join('')
}

function plainKey(value: string): boolean {
  return (
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) &&
    !reservedWords.has(value.toLowerCase())
  )
}

// Words that YAML 1.1 parsers read as booleans or null.
const reservedWords = new Set([
  'y',
  'n',
  'yes',
  'no',
  'on',
  'off',
  'true',
  'false',
  'null',
])

// The yaml package writes these characters raw inside double quotes. The
// unsafe-libyaml 0.2.11 reader that Goose's serde_yaml uses rejects DEL and
// C1 controls, and U+FFFE and U+FFFF (reader.rs:381-388). It reads U+0085,
// U+2028 and U+2029 as line breaks. Its scanner decodes \xXX and \uXXXX to
// the same code point (scanner.rs:2302-2375). Every string Atlas writes is
// double-quoted and every plain key is an ASCII identifier, so these
// characters can only occur inside double quotes.
function escapeRawControls(text: string): string {
  return text.replace(/[\x7f-\x9f\u2028\u2029\ufffe\uffff]/g, (char) => {
    const code = char.charCodeAt(0)

    return code <= 0xff
      ? `\\x${code.toString(16).padStart(2, '0')}`
      : `\\u${code.toString(16).padStart(4, '0')}`
  })
}
