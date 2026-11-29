import type checkbox from '@inquirer/checkbox'
import { type Separator } from '@inquirer/checkbox'
import {
  fitPickerText,
  pickerColumns,
  wrapPickerWords,
} from './picker-layout.ts'
import { createStyle } from './style.ts'
import { isUnicodeSupported, terminalSymbols } from './symbols.ts'

type CheckboxConfig<Value> = Parameters<typeof checkbox<Value>>[0]
type PromptContext = NonNullable<Parameters<typeof checkbox>[1]>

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

function pickerTheme(
  action: PickerConfig<unknown>['action'],
  output: PromptContext['output'],
): CheckboxConfig<unknown>['theme'] {
  const stream = output ?? process.stderr

  const style = createStyle({
    isTTY: 'isTTY' in stream && stream.isTTY === true,
  })

  const unicode = isUnicodeSupported()
  const symbols = terminalSymbols(unicode)
  const columns = pickerColumns() - 1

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
      description: (text: string) =>
        style.hint(
          text
            .split('\n')
            .map((line) => {
              const indent = line.match(/^ */)?.[0] ?? ''

              return wrapPickerWords(line.trim().split(/\s+/), {
                width: columns,
                indent,
              })
            })
            .join('\n'),
        ),
      answer: () => '',
      error: style.error,
      keysHelpTip: () =>
        wrapPickerWords(
          [
            [unicode ? '↑↓' : 'up/down', 'move'],
            ['space', 'toggle'],
            ['a', 'all'],
            ['i', 'invert'],
            ['enter', action],
            ['esc/ctrl+c', 'cancel'],
          ].map(([key, hint]) => `${key} ${style.hint(hint!)}`),
          { width: columns, separator: style.hint(` ${symbols.info} `) },
        ),
    },
    i18n: { disabledError: 'This pack is already selected.' },
  }
}

function loadCheckbox(): {
  default: typeof checkbox
  Separator: typeof Separator
} {
  const { NO_COLOR, NODE_DISABLE_COLORS, FORCE_COLOR } = process.env

  const suppressForce =
    (NO_COLOR || NODE_DISABLE_COLORS) && FORCE_COLOR !== undefined

  if (suppressForce) delete process.env.FORCE_COLOR

  try {
    // Inquirer's color probe can trigger Bun's "NO_COLOR is ignored" warning
    // when NO_COLOR and FORCE_COLOR are both set.

    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Load before restoring the environment.
    const library = require('@inquirer/checkbox') as ReturnType<
      typeof loadCheckbox
    >

    return library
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

  const { output = process.stderr, signal } = context
  const input: NodeJS.ReadableStream = context.input ?? process.stdin
  const escape = new AbortController()
  const cancelled = new PickerCancelled()

  const cancel = (_text: string, key?: { name?: string }) => {
    if (key?.name === 'escape') escape.abort(cancelled)
  }

  // Inquirer owns readline and handles Ctrl+C. Esc is an Atlas shortcut.
  const answer = checkboxPrompt<Value>(
    {
      ...config,
      message: wrapPickerWords(config.message.split(/\s+/), {
        width: pickerColumns() - 3,
      }),
      loop: false,
      // Leave room for the title, detail and key help on a 24-row terminal.
      pageSize: Math.max(7, (process.stderr.rows || 24) - 10),
      theme: pickerTheme(action, output),
    },
    {
      input,
      output,
      signal: signal ? AbortSignal.any([signal, escape.signal]) : escape.signal,
      clearPromptOnDone: true,
    },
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
