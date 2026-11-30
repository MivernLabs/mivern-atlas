import { afterEach, beforeEach, expect, test } from 'bun:test'
import { render } from '@inquirer/testing'
import { pick, pickerGroup, PickerCancelled } from '../../src/terminal/index.ts'

const originalColumns = Object.getOwnPropertyDescriptor(
  process.stderr,
  'columns',
)

const terminalEnv = {
  TERM: process.env.TERM,
  CI: process.env.CI,
  WT_SESSION: process.env.WT_SESSION,
  TERMINUS_SUBLIME: process.env.TERMINUS_SUBLIME,
  ConEmuTask: process.env.ConEmuTask,
  TERM_PROGRAM: process.env.TERM_PROGRAM,
  TERMINAL_EMULATOR: process.env.TERMINAL_EMULATOR,
}

beforeEach(() => {
  for (const name of Object.keys(terminalEnv)) delete process.env[name]

  process.env.TERM = 'xterm-256color'

  Object.defineProperty(process.stderr, 'columns', {
    configurable: true,
    value: 80,
  })
})

afterEach(() => {
  if (originalColumns)
    Object.defineProperty(process.stderr, 'columns', originalColumns)
  else Reflect.deleteProperty(process.stderr, 'columns')

  for (const [name, value] of Object.entries(terminalEnv)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const config = {
  message: 'Choose packs',
  action: 'add',
  choices: [pickerGroup('Bundled'), { name: 'Core', value: 'core' }],
} as const

test('renders the Atlas theme and key help', async () => {
  const prompt = await render(pick<string>, config)
  const screen = prompt.getScreen()

  expect(screen).toContain('? Choose packs')
  expect(screen).toContain('Bundled')
  expect(screen).toContain('› ◯ Core')
  expect(screen).toContain('enter add')
  expect(screen).toContain('esc/ctrl+c cancel')

  prompt.events.keypress('enter')
  expect(await prompt.answer).toEqual([])
})

for (const key of [{ name: 'escape' }, { name: 'c', ctrl: true }]) {
  test(`clears the picker on ${key.name === 'escape' ? 'Esc' : 'Ctrl+C'}`, async () => {
    const prompt = await render(pick<string>, config)

    prompt.events.keypress(key)
    await expect(prompt.answer).rejects.toBeInstanceOf(PickerCancelled)
  })
}

for (const [term, move] of [
  ['xterm-256color', '↑↓ move'],
  ['linux', 'up/dn move'],
] as const) {
  test(`shows one line of update key help at 80 columns with TERM=${term}`, async () => {
    process.env.TERM = term
    const prompt = await render(pick<string>, { ...config, action: 'update' })
    const screen = prompt.getScreen()
    const help = screen.split('\n').at(-1)!

    if (term === 'linux') expect(screen).toContain('> ( ) Core')

    expect(help).toStartWith(move)
    expect(help).toContain('enter update')
    expect(help).toEndWith('esc/ctrl+c cancel')
    expect(Bun.stringWidth(help)).toBeLessThanOrEqual(80)

    prompt.events.keypress('enter')
    expect(await prompt.answer).toEqual([])
  })
}

test('the Esc listener ignores a keypress without key data', async () => {
  const prompt = await render(pick<string>, config)
  // Invoke Atlas's listener alone. Inquirer's readline listener expects a key.
  const listener = prompt.input.listeners('keypress').at(-1)!

  expect(() => Reflect.apply(listener, prompt.input, [''])).not.toThrow()
  prompt.events.keypress({ name: 'escape' })
  await expect(prompt.answer).rejects.toBeInstanceOf(PickerCancelled)
})

test('returns an empty selection when the picker has no choice rows', async () => {
  const answer = await pick<string>({
    ...config,
    choices: [pickerGroup('Bundled')],
  })

  expect(answer).toEqual([])
})
