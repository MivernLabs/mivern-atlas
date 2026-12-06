import { AsyncLocalStorage } from 'node:async_hooks'
import { styleText } from 'node:util'

type ColorStream = { readonly isTTY?: boolean | undefined }

export type ColorPreference = 'always' | 'never'

const colorPreference = new AsyncLocalStorage<ColorPreference | undefined>()

export function withColorPreference<T>(
  preference: ColorPreference | undefined,
  run: () => T,
): T {
  return colorPreference.run(preference, run)
}

export function colorEnabled(
  stream: ColorStream,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const preference = colorPreference.getStore()

  if (preference !== undefined) return preference === 'always'

  if (env.NO_COLOR) return false
  if (env.FORCE_COLOR !== undefined)
    return !['0', 'false'].includes(env.FORCE_COLOR)

  return stream.isTTY === true && env.TERM !== 'dumb'
}

const formats = {
  success: 'green',
  warning: 'yellow',
  error: 'red',
  accent: 'blue',
  hint: 'dim',
  path: 'cyan',
  pack: 'bold',
  bold: 'bold',
  dim: 'dim',
} as const

export type Style = {
  readonly [Role in keyof typeof formats]: (text: string) => string
}

export function createStyle(
  stream: ColorStream,
  env: NodeJS.ProcessEnv = process.env,
): Style {
  const enabled = colorEnabled(stream, env)

  // Atlas resolves color policy for the destination before applying ANSI codes.
  const format = (role: keyof Style) => (text: string) =>
    enabled ? styleText(formats[role], text, { validateStream: false }) : text

  return {
    success: format('success'),
    warning: format('warning'),
    error: format('error'),
    accent: format('accent'),
    hint: format('hint'),
    path: format('path'),
    pack: format('pack'),
    bold: format('bold'),
    dim: format('dim'),
  }
}
