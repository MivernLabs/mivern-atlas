import { Writable } from 'node:stream'
import { type WriteStream } from 'node:tty'
import { type default as YoctoSpinner, type Spinner } from 'yocto-spinner'
import {
  accentColor,
  beforeTerminalWrite,
  canWriteTerminal,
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
      if (!canWriteTerminal(stream)) {
        done()

        return
      }

      const text = chunk.toString()
      const space = text.indexOf(' ')

      // Yocto colors the frame according to its own stdout policy. Replace
      // that color with Atlas's stderr style and keep cursor controls intact.
      if (space === -1) stream.write(text)
      else {
        const frame = Bun.stripANSI(text.slice(0, space))
        const line = `${paint?.(frame) ?? frame}${text.slice(space)}`
        const width = Math.max(1, (stream.columns || 80) - 3)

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
    cursorTo: (...args: Parameters<ProgressStream['cursorTo']>) =>
      !canWriteTerminal(stream) || stream.cursorTo(...args),
    moveCursor: (...args: Parameters<ProgressStream['moveCursor']>) =>
      !canWriteTerminal(stream) || stream.moveCursor(...args),
    clearLine: (...args: Parameters<ProgressStream['clearLine']>) =>
      !canWriteTerminal(stream) || stream.clearLine(...args),
  })
}

function newSpinner(stream: Writable, frames: string[]): Spinner {
  // The wrapper already checked interactivity. Yocto reads the live
  // environment on construction and probes color when the module loads.
  const env = process.env

  const suppressed = {
    CI: env.CI,
    TERM: env.TERM === 'dumb' ? env.TERM : undefined,
    FORCE_COLOR:
      env.NO_COLOR || env.NODE_DISABLE_COLORS ? env.FORCE_COLOR : undefined,
  }

  for (const [key, value] of Object.entries(suppressed)) {
    if (value !== undefined) delete env[key]
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Load before restoring the environment.
    const { default: yoctoSpinner } = require('yocto-spinner') as {
      default: typeof YoctoSpinner
    }

    return yoctoSpinner({ stream, spinner: { frames }, handleSignals: false })
  } finally {
    for (const [key, value] of Object.entries(suppressed)) {
      if (value !== undefined) env[key] = value
    }
  }
}

function createProgress(
  stream: ProgressStream,
  env: NodeJS.ProcessEnv,
  schedule: NonNullable<ProgressOptions['schedule']>,
) {
  let text = ''
  let cancelStart: (() => void) | undefined
  let removeWriteHook: (() => void) | undefined
  let spinner: Spinner | undefined

  return {
    scopes: 0,
    update(line: OutputLine) {
      const next = renderLine(line)

      if (next === text) return

      text = next

      if (spinner) spinner.text = text
      else {
        cancelStart ??= schedule(() => {
          const unicode = isUnicodeSupported(process.platform, env)

          const active = newSpinner(spinnerStream(stream, env), [
            ...terminalSymbols(unicode).spinner,
          ]).start(text)

          spinner = active
          removeWriteHook = beforeTerminalWrite(() => active.clear())
        }, 200)
      }
    },
    stop() {
      cancelStart?.()
      removeWriteHook?.()

      // Ctrl+C can drop the end of a synchronized frame before the terminal
      // reads it, so end synchronized output again before showing the cursor.
      if (spinner && canWriteTerminal(stream)) stream.write('\x1b[?2026l')

      spinner?.stop()
    },
  }
}

const progressByStream = new WeakMap<
  ProgressStream,
  ReturnType<typeof createProgress>
>()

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
  if (
    !enabled ||
    !stream.isTTY ||
    env.CI !== undefined ||
    env.TERM === 'dumb' ||
    signal.aborted
  )
    return run()

  const progress =
    progressByStream.get(stream) ?? createProgress(stream, env, schedule)

  progressByStream.set(stream, progress)
  progress.scopes += 1
  let settled = false

  const release = () => {
    if (settled) return

    settled = true
    progress.scopes -= 1

    if (progress.scopes === 0) {
      progressByStream.delete(stream)
      progress.stop()
    }
  }

  signal.addEventListener('abort', release, { once: true })

  try {
    return await run((line) => {
      if (!settled) progress.update(line)
    })
  } finally {
    signal.removeEventListener('abort', release)
    release()
  }
}
