/* eslint no-console: "off" -- Bun preloads can wrap the global console methods. */

const beforeWrites = new Set<() => void>()

export function beforeTerminalWrite(clear: () => void): () => void {
  beforeWrites.add(clear)

  return () => {
    beforeWrites.delete(clear)
  }
}

export function writeStdoutLine(text: string): void {
  for (const clear of beforeWrites) clear()

  console.log(text)
}

export function writeStderrLine(text: string): void {
  writeStderr(text + '\n')
}

export function writeStderr(text: string): void {
  for (const clear of beforeWrites) clear()

  process.stderr.write(text)
}
