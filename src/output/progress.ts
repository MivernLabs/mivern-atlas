import { Writable } from 'node:stream'
import { type WriteStream } from 'node:tty'
import { type default as YoctoSpinner, type Spinner } from 'yocto-spinner'
import {
  accentColor,
  isUnicodeSupported,
  terminalSymbols,
} from '../terminal/index.ts'
import { type OutputLine } from './line.ts'
import { renderLine } from './render.ts'

export type OnProgress = (line: OutputLine) => void

export type RunWithProgress = <T>(
  run: (onProgress?: OnProgress) => Promise<T>,
) => Promise<T>

type ProgressStream = Pick<
  WriteStream,
  'write' | 'columns' | 'cursorTo' | 'moveCursor' | 'clearLine'
> & { readonly isTTY?: boolean }

type ProgressOptions = {
  readonly signal: AbortSignal
  readonly enabled: boolean
  readonly stream?: ProgressStream
  readonly env?: NodeJS.ProcessEnv
  readonly schedule?: (start: () => void, delay: number) => () => void
}

function scheduleStart(start: () => void, delay: number): () => void {
  const timer = setTimeout(start, delay)

  return () => clearTimeout(timer)
}

function spinnerStream(
  stream: ProgressStream,
  env: NodeJS.ProcessEnv,
): Writable {
  const paint = accentColor(stream, env)

  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      const text = chunk.toString()
      const space = text.indexOf(' ')

      // Yocto colors the frame according to its own stdout policy. Replace
      // that color with Atlas's stderr style and keep cursor controls intact.
      if (space === -1) stream.write(text)
      else {
        const frame = Bun.stripANSI(text.slice(0, space))
        const line = `${paint?.(frame) ?? frame}${text.slice(space)}`
        const width = Math.max(1, (stream.columns || 80) - 1)

        stream.write(Bun.sliceAnsi(line, 0, width))
      }

      done()
    },
  })

  // The renderer keeps every frame on one row. The adapter also confines
  // Yocto's write hook to the spinner so it never hooks stdout.
  return Object.assign(output, {
    isTTY: true,
    columns: Number.MAX_SAFE_INTEGER,
    cursorTo: stream.cursorTo.bind(stream),
    moveCursor: stream.moveCursor.bind(stream),
    clearLine: stream.clearLine.bind(stream),
  })
}

function newSpinner(stream: Writable, frames: string[]): Spinner {
  // Yocto's color check runs at import time and Bun warns when FORCE_COLOR
  // and NO_COLOR conflict. Atlas owns that decision for stderr.
  const forceColor = process.env.NO_COLOR ? process.env.FORCE_COLOR : undefined

  if (forceColor !== undefined) delete process.env.FORCE_COLOR

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Load before restoring the environment.
    const { default: yoctoSpinner } = require('yocto-spinner') as {
      default: typeof YoctoSpinner
    }

    return yoctoSpinner({ stream, spinner: { frames }, handleSignals: false })
  } finally {
    if (forceColor !== undefined) process.env.FORCE_COLOR = forceColor
  }
}

export async function withProgress<T>(
  {
    signal,
    enabled,
    stream = process.stderr,
    env = process.env,
    schedule = scheduleStart,
  }: ProgressOptions,
  run: (onProgress?: OnProgress) => Promise<T>,
): Promise<T> {
  if (!enabled || !stream.isTTY || 'CI' in env || env.TERM === 'dumb')
    return run()

  let text = ''
  let cancelStart: (() => void) | undefined
  let spinner: Spinner | undefined

  const stop = () => {
    cancelStart?.()
    spinner?.stop()
  }

  signal.addEventListener('abort', stop, { once: true })

  try {
    return await run((line) => {
      if (signal.aborted) return

      const next = renderLine(line)

      if (next === text) return

      text = next

      if (spinner) spinner.text = text
      else {
        cancelStart ??= schedule(() => {
          const unicode = isUnicodeSupported(process.platform, env)

          spinner = newSpinner(spinnerStream(stream, env), [
            ...terminalSymbols(unicode).spinner,
          ]).start(text)
        }, 200)
      }
    })
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
