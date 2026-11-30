// Characters a terminal or editor could hide or reorder: C1 controls, the
// soft hyphen, the Arabic letter mark, zero-width characters, line and
// paragraph separators, bidi controls, invisible operators and the byte
// order mark.
const hidden =
  /[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

// Text with each hidden character as a \uXXXX escape, so it cannot hide or
// reorder the text around it.
export function escapeHidden(text: string): string {
  return text.replace(
    hidden,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}

// A heading as a JSON string for the comment line, warnings and errors.
// Hidden characters show as escapes, and each "--" becomes a hyphen and the
// escape \u002d, so a heading cannot close an HTML comment.
export function quoteHeading(heading: string): string {
  return escapeHidden(JSON.stringify(heading)).replaceAll('--', '-\\u002d')
}
