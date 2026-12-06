/* eslint no-console: "off" -- Bun preloads can wrap the global console methods. */

import { AsyncLocalStorage } from 'node:async_hooks'

const beforeWrites = new Set<() => void>()
const terminalOutput = new AsyncLocalStorage<{ hungUp: boolean }>()

export function withTerminalOutput<T>(
  run: (hangup: (cleanup: () => void) => void) => T,
): T {
  const output = { hungUp: false }

  return terminalOutput.run(output, () =>
    run((cleanup) => {
      output.hungUp = true
      // Signal handlers can run outside the command's async context.
      terminalOutput.run(output, cleanup)
    }),
  )
}

export function canWriteTerminal(stream: {
  readonly isTTY?: boolean | undefined
}): boolean {
  return !terminalOutput.getStore()?.hungUp || !stream.isTTY
}

export function beforeTerminalWrite(clear: () => void): () => void {
  beforeWrites.add(clear)

  return () => {
    beforeWrites.delete(clear)
  }
}

export function writeStdoutLine(text: string): void {
  if (!canWriteTerminal(process.stdout)) return

  for (const clear of beforeWrites) clear()

  console.log(text)
}

export function writeStderrLine(text: string): void {
  writeStderr(text + '\n')
}

export function writeStderr(text: string): void {
  if (!canWriteTerminal(process.stderr)) return

  for (const clear of beforeWrites) clear()

  process.stderr.write(text)
}
