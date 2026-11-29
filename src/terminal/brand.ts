import { isUnicodeSupported } from './symbols.ts'
import { colorEnabled, createStyle } from './style.ts'

type BrandStream = { readonly isTTY?: boolean | undefined }

export function supportsTrueColor(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit'
}

export function brandColor(
  stream: BrandStream,
  env: NodeJS.ProcessEnv = process.env,
): ((text: string) => string) | undefined {
  if (!isUnicodeSupported(process.platform, env)) return undefined

  return accentColor(stream, env)
}

export function accentColor(
  stream: BrandStream,
  env: NodeJS.ProcessEnv = process.env,
): ((text: string) => string) | undefined {
  if (!colorEnabled(stream, env)) return undefined

  return supportsTrueColor(env)
    ? (text) => `\x1b[38;2;115;133;255m${text}\x1b[39m`
    : createStyle(stream, env).accent
}
