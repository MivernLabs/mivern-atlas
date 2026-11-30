export const completionCallback = '__complete'

export function replaceTemplate(
  template: string,
  original: string,
  replacement: string,
  count = 1,
): string {
  if (template.split(original).length !== count + 1)
    throw new Error(`Unexpected shell completion template at ${original}.`)

  return template.replaceAll(original, () => replacement)
}

export function spliceTemplate(
  template: string,
  first: string,
  last: string,
  replacement: string,
): string {
  const start = template.indexOf(first)
  const end = template.indexOf(last, start + first.length)

  if (start === -1 || end === -1)
    throw new Error(`Unexpected shell completion template at ${first}.`)

  return template.slice(0, start) + replacement + template.slice(end)
}
