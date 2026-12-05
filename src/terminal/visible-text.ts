export function visibleTerminalText(text: string): string {
  return Bun.stripANSI(text).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ')
}
