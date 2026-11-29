import { expect, test } from 'bun:test'
import { render } from '@inquirer/testing'
import { pick, pickerGroup, PickerCancelled } from '../../src/terminal/index.ts'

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
  expect(screen).toContain('ctrl+c/esc cancel')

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
