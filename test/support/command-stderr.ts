// Tests using a pipe can assert on warnings and errors independently of
// the operation summary. The brand tests check the raw bytes of both streams.
export function commandStderr(text: string): string {
  return text
    .replace(/^\[atlas\] atlas \S+ [·-] \d+ packs pinned [·-] \d+ hosts\n/m, '')
    .replace(/^\[atlas\] done in \d+\.\d s\n/m, '')
}
