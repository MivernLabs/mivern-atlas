import type * as Inquirer from '@inquirer/core'
import { fitPickerText, wrapPickerWords } from './picker-layout.ts'
import {
  loadPickerLibrary,
  pickerHeader,
  runPicker,
  type PromptContext,
} from './picker.ts'
import { type Style } from './style.ts'
import { terminalSymbols } from './symbols.ts'

type Choice<Value> = {
  readonly value: Value
  readonly name: string
  readonly suffix?: string | undefined
  readonly checked: boolean
  readonly locked: boolean
}

type Group<Value> = {
  readonly title: string
  readonly choices: readonly Choice<Value>[]
}

type Config<Value> = {
  readonly title: string
  readonly groups: readonly Group<Value>[]
  readonly summary: (checked: ReadonlySet<Value>, style: Style) => string
}

export function pickGrouped<Value>(
  config: Config<Value>,
  context: PromptContext = {},
): Promise<ReadonlySet<Value>> {
  const inquirer = loadPickerLibrary(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Load before restoring the environment.
    return require('@inquirer/core') as typeof Inquirer
  })

  const groupedPrompt = inquirer.createPrompt<
    ReadonlySet<Value>,
    Config<Value> & { style: Style }
  >((config, done) => GroupedPrompt(config, done, inquirer))

  return runPicker(
    (promptContext, style) =>
      groupedPrompt({ ...config, style }, promptContext),
    context,
  )
}

function groupRows<Value>(groups: readonly Group<Value>[]) {
  return groups.flatMap(({ title, choices }) =>
    choices.length === 0
      ? []
      : [
          { kind: 'title' as const, title },
          ...choices.map((choice) => ({
            kind: 'choice' as const,
            choice,
            choices,
          })),
        ],
  )
}

function GroupedPrompt<Value>(
  { title, groups, summary, style }: Config<Value> & { style: Style },
  done: (checked: ReadonlySet<Value>) => void,
  inquirer: typeof Inquirer,
): string {
  const {
    isDownKey,
    isEnterKey,
    isNumberKey,
    isSpaceKey,
    isUpKey,
    useKeypress,
    useMemo,
    usePagination,
    useState,
  } = inquirer

  const rows = useMemo(() => groupRows(groups), [groups])

  const positions = useMemo(
    () => rows.flatMap((row, index) => (row.kind === 'choice' ? [index] : [])),
    [rows],
  )

  const [position, setPosition] = useState(0)

  const [checked, setChecked] = useState(
    () =>
      new Set(
        groups.flatMap(({ choices }) =>
          choices.filter((choice) => choice.checked).map(({ value }) => value),
        ),
      ),
  )

  const active = positions[position]!
  const symbols = terminalSymbols()

  const { message, help, width } = pickerHeader(
    title,
    'apply',
    style,
    'toggle pack',
  )

  const total = useMemo(
    () => summary(checked, style),
    [checked, style, summary],
  )

  const footer = total
    .split('\n')
    .map((line) => wrapPickerWords(line.split(' '), { width }))
    .join('\n')

  function toggle(choices: readonly Choice<Value>[], enabled?: boolean): void {
    const next = new Set(checked)

    for (const choice of choices) {
      if (choice.locked) continue

      if (enabled ?? !checked.has(choice.value)) next.add(choice.value)
      else next.delete(choice.value)
    }

    setChecked(next)
  }

  useKeypress((key) => {
    const row = rows[active]!

    if (isEnterKey(key)) done(checked)
    else if (isUpKey(key, ['vim'])) setPosition(Math.max(0, position - 1))
    else if (isDownKey(key, ['vim']))
      setPosition(Math.min(positions.length - 1, position + 1))
    else if (key.name === 'i') toggle(groups.flatMap(({ choices }) => choices))
    else if (isNumberKey(key)) {
      const index = Number(key.name) - 1
      const target = rows[positions[index]!]

      if (target?.kind === 'choice') {
        setPosition(index)
        toggle([target.choice])
      }
    } else if (row.kind === 'choice') {
      if (isSpaceKey(key)) toggle([row.choice])
      else if (key.name === 'a') {
        const enable = row.choices.some(
          (choice) => !choice.locked && !checked.has(choice.value),
        )

        toggle(row.choices, enable)
      }
    }
  })

  const chrome = [message, footer, help].reduce(
    (count, text) => count + text.split('\n').length,
    1,
  )

  const page = usePagination({
    items: rows,
    active,
    loop: false,
    pageSize: Math.max(2, (process.stderr.rows || 24) - chrome),
    renderItem({ item, isActive }) {
      if (item.kind === 'title')
        return '  ' + style.pack(fitPickerText(item.title, width - 2))

      const cursor = isActive ? symbols.cursor : ' '

      const checkbox = checked.has(item.choice.value)
        ? symbols.checked
        : symbols.unchecked

      const prefix = `${cursor} ${checkbox} `

      const suffix = item.choice.suffix ?? ''
      const available = width - Bun.stringWidth(prefix + suffix)
      const name = fitPickerText(item.choice.name, available)
      const line = prefix + name + suffix

      if (item.choice.locked) return style.hint(line)

      return isActive ? style.accent(line) : line
    },
  })

  return `${style.accent('?')} ${style.bold(message)}\n${page}\n\n${footer}\n${help}\x1b[?25l`
}
