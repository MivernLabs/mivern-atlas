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

export function templateAnchor(template: string, anchor: string): number {
  if (template.split(anchor).length !== 2)
    throw new Error(`Unexpected shell completion template at ${anchor}.`)

  return template.indexOf(anchor)
}

export function spliceTemplate(
  template: string,
  first: string,
  last: string,
  replacement: string,
): string {
  const start = templateAnchor(template, first)
  const end = templateAnchor(template, last)

  if (end < start + first.length)
    throw new Error(`Unexpected shell completion template at ${first}.`)

  return template.slice(0, start) + replacement + template.slice(end)
}
