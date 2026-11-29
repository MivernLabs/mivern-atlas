import { describe, expect, test } from 'bun:test'
import {
  canPrompt,
  colorEnabled,
  createStyle,
  isUnicodeSupported,
  terminalSymbols,
} from '../../src/terminal/index.ts'

describe('colorEnabled', () => {
  test('checks each stream and disables automatic color for TERM=dumb', () => {
    const stdout = { isTTY: undefined }
    const stderr = { isTTY: true }
    expect(colorEnabled(stdout, {})).toBe(false)
    expect(colorEnabled(stderr, {})).toBe(true)
    expect(colorEnabled(stderr, { TERM: 'dumb' })).toBe(false)
  })

  test('a nonempty NO_COLOR wins even with FORCE_COLOR set', () => {
    const stream = { isTTY: true }
    expect(colorEnabled(stream, { NO_COLOR: '0' })).toBe(false)

    expect(colorEnabled(stream, { NO_COLOR: '1', FORCE_COLOR: '1' })).toBe(
      false,
    )

    expect(colorEnabled(stream, { NO_COLOR: '' })).toBe(true)

    expect(
      colorEnabled({ isTTY: false }, { NO_COLOR: '', FORCE_COLOR: '1' }),
    ).toBe(true)
  })

  test('FORCE_COLOR overrides stream and terminal detection', () => {
    expect(colorEnabled({ isTTY: true }, { FORCE_COLOR: '0' })).toBe(false)
    expect(colorEnabled({ isTTY: true }, { FORCE_COLOR: 'false' })).toBe(false)
    expect(colorEnabled({}, { FORCE_COLOR: '1', TERM: 'dumb' })).toBe(true)
    expect(colorEnabled({}, { FORCE_COLOR: '' })).toBe(true)
  })

  test('every style adds ANSI codes while preserving text with color on', () => {
    const style = createStyle({ isTTY: false }, { FORCE_COLOR: '1' })
    const plain = '  core\n'

    for (const format of Object.values(style)) {
      const colored = format(plain)
      expect(colored).not.toBe(plain)
      expect(Bun.stripANSI(colored)).toBe(plain)
    }
  })

  test('every style is a passthrough when color is disabled', () => {
    const style = createStyle({ isTTY: true }, { NO_COLOR: '1' })

    for (const format of Object.values(style)) {
      expect(format('  core\n')).toBe('  core\n')
    }
  })
})

describe('terminalSymbols', () => {
  test('falls back on the Linux kernel console and legacy Windows', () => {
    const fallback = terminalSymbols(isUnicodeSupported('win32', {}))

    expect(fallback).toEqual({
      ok: '√',
      fail: '×',
      warn: '!',
      info: '-',
      next: '->',
      cursor: '>',
      checked: '(*)',
      unchecked: '( )',
      spinner: ['-', '\\', '|', '/'],
    })

    expect(
      terminalSymbols(isUnicodeSupported('linux', { TERM: 'linux' })),
    ).toEqual(fallback)
  })

  test('uses Unicode on modern Windows terminals and other platforms', () => {
    expect(
      terminalSymbols(isUnicodeSupported('win32', { WT_SESSION: '1' })).ok,
    ).toBe('✓')

    expect(isUnicodeSupported('win32', { TERM_PROGRAM: 'vscode' })).toBe(true)
    expect(isUnicodeSupported('win32', { CI: 'true' })).toBe(true)
    expect(isUnicodeSupported('darwin', {})).toBe(true)
  })
})

describe('canPrompt', () => {
  const interactive = {
    stdin: { isTTY: true },
    stdout: { isTTY: true },
    stderr: { isTTY: true },
    env: {},
  }

  test('requires stdin, stdout and stderr to be TTYs', () => {
    expect(canPrompt({}, interactive)).toBe(true)
    expect(canPrompt({}, { ...interactive, stdin: {} })).toBe(false)
    expect(canPrompt({}, { ...interactive, stdout: {} })).toBe(false)
    expect(canPrompt({}, { ...interactive, stderr: {} })).toBe(false)
  })

  test('disables prompts for CI except for empty, zero and false values', () => {
    for (const CI of ['', '0', 'false']) {
      expect(canPrompt({}, { ...interactive, env: { CI } })).toBe(true)
    }

    for (const CI of ['1', 'true', 'False']) {
      expect(canPrompt({}, { ...interactive, env: { CI } })).toBe(false)
    }
  })

  test('disables prompts for TERM=dumb, JSON and no-input mode', () => {
    expect(canPrompt({}, { ...interactive, env: { TERM: 'dumb' } })).toBe(false)
    expect(canPrompt({ json: true }, interactive)).toBe(false)
    expect(canPrompt({ noInput: true }, interactive)).toBe(false)
  })
})
