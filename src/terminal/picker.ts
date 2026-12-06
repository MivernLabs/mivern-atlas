import { Writable } from 'node:stream'
import { isatty } from 'node:tty'
import type checkbox from '@inquirer/checkbox'
import { type Separator } from '@inquirer/checkbox'
import {
  fitPickerText,
  pickerColumns,
  wrapPickerWords,
} from './picker-layout.ts'
import { createStyle, type Style } from './style.ts'
import { isUnicodeSupported, terminalSymbols } from './symbols.ts'
import { canWriteTerminal } from './write.ts'

type CheckboxConfig<Value> = Parameters<typeof checkbox<Value>>[0]
export type PromptContext = NonNullable<Parameters<typeof checkbox>[1]>

export type PickerConfig<Value> = Pick<
  CheckboxConfig<Value>,
  'message' | 'choices'
> & { action: 'update' | 'add' }

export class PickerCancelled extends Error {}

export function pickerGroup(title: string): Separator {
  return {
    type: 'separator',
    separator: ` ${fitPickerText(title, pickerColumns() - 3)}`,
  }
}

export function pickerHeader(
  title: string,
  action: string,
  style: Style,
  all = 'all',
): { message: string; help: string; width: number } {
  const unicode = isUnicodeSupported()
  const width = pickerColumns() - 1
  const titleWidth = width - 2

  const titleWords = title
    .split(/\s+/)
    .map((word) => fitPickerText(word, titleWidth))

  const message = wrapPickerWords(titleWords, { width: titleWidth })

  const help = wrapPickerWords(
    [
      [unicode ? '↑↓' : 'up/dn', 'move'],
      ['space', 'toggle'],
      ['a', all],
      ['i', 'invert'],
      ['enter', action],
      ['esc/ctrl+c', 'cancel'],
    ].map(([key, hint]) => `${key} ${style.hint(hint!)}`),
    { width, separator: style.hint(` ${terminalSymbols(unicode).info} `) },
  )

  return { message, help, width }
}

function pickerChrome<Value>(config: PickerConfig<Value>, style: Style) {
  const unicode = isUnicodeSupported()

  const { message, help, width } = pickerHeader(
    config.message,
    config.action,
    style,
  )

  const disabledError = 'This pack is already selected.'

  function description(text: string): string {
    const lines = text.split('\n').flatMap((line) => {
      const indent = line.match(/^ */)?.[0] ?? ''

      const words = line
        .trim()
        .split(/\s+/)
        .map((word) => fitPickerText(word, width - indent.length))

      return wrapPickerWords(words, { width, indent }).split('\n')
    })

    if (config.action === 'add' && lines.length > 4) {
      const ellipsis = unicode ? '…' : '...'

      const last = Bun.sliceAnsi(
        lines[3]!,
        0,
        width - Bun.stringWidth(ellipsis),
      )

      return [...lines.slice(0, 3), last.trimEnd() + ellipsis].join('\n')
    }

    return lines.join('\n')
  }

  const height = (text: string) => text.split('\n').length
  let detailRows = 0
  let errorRows = 0

  for (const choice of config.choices) {
    if (!choice || typeof choice !== 'object' || !('value' in choice)) continue

    if (choice.disabled)
      errorRows = height(wrapPickerWords(disabledError.split(' '), { width }))
    else if (choice.description)
      detailRows = Math.max(detailRows, height(description(choice.description)))
  }

  // Inquirer inserts a blank line before the detail or key help.
  const chromeRows = height(message) + height(help) + detailRows + errorRows + 1
  const pageSize = Math.max(7, (process.stderr.rows || 24) - chromeRows)

  return { message, help, description, disabledError, pageSize }
}

function pickerTheme(
  chrome: ReturnType<typeof pickerChrome>,
  style: ReturnType<typeof createStyle>,
): CheckboxConfig<unknown>['theme'] {
  const symbols = terminalSymbols()

  return {
    prefix: { idle: style.accent('?'), done: style.success(symbols.ok) },
    spinner: { frames: symbols.spinner.map(style.accent) },
    icon: {
      cursor: style.accent(symbols.cursor),
      checked: ` ${symbols.checked}`,
      unchecked: ` ${symbols.unchecked}`,
      disabledChecked: ` ${symbols.checked}`,
      disabledUnchecked: ` ${symbols.unchecked}`,
    },
    keybindings: ['vim'],
    style: {
      message: style.bold,
      highlight: style.accent,
      disabled: style.hint,
      description: (text: string) => style.hint(chrome.description(text)),
      answer: () => '',
      error: (text: string) =>
        style.error(
          wrapPickerWords(text.split(' '), { width: pickerColumns() - 1 }),
        ),
      keysHelpTip: () => chrome.help,
    },
    i18n: { disabledError: chrome.disabledError },
  }
}

function loadCheckbox(): {
  default: typeof checkbox
  Separator: typeof Separator
} {
  return loadPickerLibrary(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Load before restoring the environment.
    return require('@inquirer/checkbox') as ReturnType<typeof loadCheckbox>
  })
}

export function loadPickerLibrary<Library>(load: () => Library): Library {
  const { NO_COLOR, NODE_DISABLE_COLORS, FORCE_COLOR } = process.env

  const suppressForce =
    (NO_COLOR || NODE_DISABLE_COLORS) && FORCE_COLOR !== undefined

  if (suppressForce) delete process.env.FORCE_COLOR

  try {
    // Inquirer's color probe can trigger Bun's "NO_COLOR is ignored" warning
    // when NO_COLOR and FORCE_COLOR are both set.

    return load()
  } finally {
    if (suppressForce) process.env.FORCE_COLOR = FORCE_COLOR
  }
}

export async function pick<Value>(
  { action, ...config }: PickerConfig<Value>,
  context: PromptContext = {},
): Promise<Value[]> {
  const { default: checkboxPrompt, Separator } = loadCheckbox()

  if (!config.choices.some((choice) => !Separator.isSeparator(choice)))
    return []

  return runPicker((promptContext, style) => {
    const chrome = pickerChrome({ ...config, action }, style)

    return checkboxPrompt<Value>(
      {
        ...config,
        message: chrome.message,
        loop: false,
        pageSize: chrome.pageSize,
        theme: pickerTheme(chrome, style),
      },
      promptContext,
    )
  }, context)
}

function pickerInput(input: NodeJS.ReadableStream): NodeJS.ReadableStream {
  const stdin = process.stdin

  if (process.platform !== 'linux' || input !== stdin || !stdin.isTTY)
    return input

  return new Proxy(stdin, {
    get(terminal, property) {
      if (property === 'setRawMode') {
        return (enabled: boolean) => {
          // Readline can reset raw mode before SIGHUP arrives. On Linux that
          // reset raises EIO if the PTY has already closed.
          if (!enabled && !isatty(terminal.fd)) return terminal

          return terminal.setRawMode(enabled)
        }
      }

      const value: unknown = Reflect.get(terminal, property)

      return typeof value === 'function' ? value.bind(terminal) : value
    },
  })
}

function pickerOutput(
  output: NonNullable<PromptContext['output']>,
  input: NodeJS.ReadableStream,
): NonNullable<PromptContext['output']> {
  const terminal = process.stderr

  if (output !== terminal || !terminal.isTTY) return output

  // Readline can see the terminal's EOF before Bun dispatches SIGHUP.
  const stdin = process.stdin

  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      const terminalEnded =
        input === stdin && stdin.isTTY && stdin.readableEnded

      if (!terminalEnded && canWriteTerminal(terminal)) terminal.write(chunk)

      done()
    },
  })

  return Object.defineProperties(stream, {
    isTTY: { value: true },
    columns: { get: () => terminal.columns },
    rows: { get: () => terminal.rows },
  })
}

export async function runPicker<Value>(
  prompt: (context: PromptContext, style: Style) => Promise<Value>,
  context: PromptContext,
): Promise<Value> {
  const { output = process.stderr, signal } = context

  const style = createStyle({
    isTTY: 'isTTY' in output && output.isTTY === true,
  })

  const input: NodeJS.ReadableStream = context.input ?? process.stdin
  const escape = new AbortController()
  const cancelled = new PickerCancelled()

  const cancel = (_text: string, key?: { name?: string }) => {
    if (key?.name === 'escape') escape.abort(cancelled)
  }

  // Inquirer owns readline and handles Ctrl+C. Esc is an Atlas shortcut.
  const answer = prompt(
    {
      input: pickerInput(input),
      output: pickerOutput(output, input),
      signal: signal ? AbortSignal.any([signal, escape.signal]) : escape.signal,
      clearPromptOnDone: true,
    },
    style,
  )

  input.on('keypress', cancel)

  try {
    return await answer
  } catch (error) {
    if (
      escape.signal.aborted ||
      (error instanceof Error && error.name === 'ExitPromptError')
    )
      throw cancelled

    throw error
  } finally {
    input.off('keypress', cancel)
  }
}
