// Gemini CLI 0.71.1 expands these references before interpreting settings.
const placeholder = /\$(?:(\w+)|\{([^}]+?)(?::-([^}]*))?\})/g

export function hasGeminiPlaceholder(value: string): boolean {
  return value.search(placeholder) !== -1
}

export function expandGeminiSetting(
  value: string,
  env: NodeJS.ProcessEnv,
): string {
  return value.replace(
    placeholder,
    (
      match,
      plain: string | undefined,
      braced: string | undefined,
      fallback: string | undefined,
    ) => {
      const name = plain ?? braced ?? ''
      const expanded = Object.hasOwn(env, name) ? env[name] : undefined

      return expanded === undefined ||
        (expanded === '' && fallback !== undefined)
        ? (fallback ?? match)
        : expanded
    },
  )
}
