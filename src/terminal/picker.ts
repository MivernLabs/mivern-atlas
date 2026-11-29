import type checkbox from '@inquirer/checkbox'
import { type Separator } from '@inquirer/checkbox'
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
  return { type: 'separator', separator: ` ${title}` }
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
      description: style.hint,
      answer: style.pack,
      error: style.error,
      keysHelpTip: () =>
        [
          [unicode ? '↑↓/j/k' : 'up/down/j/k', 'move'],
          ['space', 'toggle'],
          ['a', 'toggle all'],
          ['i', 'invert'],
          ['enter', action],
          ['ctrl+c/esc', 'cancel'],
        ]
          .map(([key, hint]) => `${key} ${style.hint(hint!)}`)
          .join(style.hint(` ${symbols.info} `)),
    },
    i18n: { disabledError: 'This pack is already selected.' },
  }
}

function loadCheckbox(): typeof checkbox {
  const { NO_COLOR, NODE_DISABLE_COLORS, FORCE_COLOR } = process.env

  const suppressForce =
    (NO_COLOR || NODE_DISABLE_COLORS) && FORCE_COLOR !== undefined

  if (suppressForce) delete process.env.FORCE_COLOR

  try {
    // Inquirer probes color when it loads. Atlas supplies all prompt colors.

    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Load before restoring the environment.
    const { default: prompt } = require('@inquirer/checkbox') as {
      default: typeof checkbox
    }

    return prompt
  } finally {
    if (suppressForce) process.env.FORCE_COLOR = FORCE_COLOR
  }
}

export async function pick<Value>(
  { action, ...config }: PickerConfig<Value>,
  context: PromptContext = {},
): Promise<Value[]> {
  const { output = process.stderr, signal } = context
  const input: NodeJS.ReadableStream = context.input ?? process.stdin
  const escape = new AbortController()
  const cancelled = new PickerCancelled()

  const cancel = (_text: string, key: { name?: string }) => {
    if (key.name === 'escape') escape.abort(cancelled)
  }

  // Inquirer owns readline and handles Ctrl+C. Esc is an Atlas shortcut.
  const answer = loadCheckbox()<Value>(
    { ...config, loop: false, theme: pickerTheme(action, output) },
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
