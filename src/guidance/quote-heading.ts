// Characters a terminal or editor could hide or reorder: C1 controls, line
// and paragraph separators, zero-width characters, bidi controls and the
// byte order mark.
const hidden = /[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g

// A heading as a JSON string for the comment line and for warnings. Hidden
// characters show as \uXXXX escapes, and each "--" becomes a hyphen and
// the escape \u002d, so a heading cannot close an HTML comment.
export function quoteHeading(heading: string): string {
  return JSON.stringify(heading)
    .replace(
      hidden,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    )
    .replaceAll('--', '-\\u002d')
}
