import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { stat, writePath } from './files/index.ts'
import { type Scope } from './host-targets.ts'
import { type Selection } from './manifest.ts'

const oldHeader = /^<!-- atlas-generated: sha256=([a-f0-9]{64}) -->\n/
const begin = /^<!-- atlas:begin sha256=([^ ]*) -->$/
const end = '<!-- atlas:end -->'

const bom = Buffer.from([0xef, 0xbb, 0xbf])
const oldRouter =
  '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n'

export const personalRules = `# Personal rules
<!-- Add instructions that apply to your work across projects. -->
`

export const projectRules = `# Project rules
<!-- Describe project-specific guidance for coding agents. -->

## Sources of truth
<!-- List the documents and files that govern this project. -->

## Working commands and validation
<!-- List the install command, targeted checks, and what CI runs. Agents run targeted checks and CI runs the full suite. -->

## Authority and Git
<!-- State who can approve changes and what Git operations agents may perform. -->

## Replaced pack rules
<!-- Name each pack rule this project replaces and state the replacement. -->
`

export function sha256(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex')
}

function normalize(text: string) {
  return text.replaceAll('\r\n', '\n')
}

export function assertLegacyGuidance(markdown: string) {
  const current = normalize(markdown)
  const match = oldHeader.exec(current)
  if (match === null || sha256(current.slice(match[0].length)) !== match[1]) {
    throw new Error(
      '.atlas/AGENTS.md has local edits or is unmanaged. Move it to a backup path, copy any intended instructions to your root AGENTS.md, then run atlas sync.',
    )
  }
}

function markerLines(text: string) {
  return [...text.matchAll(/^<!-- atlas:(?:begin|end)\b[^\r\n]*/gm)]
}

function section(body: string) {
  if (markerLines(body).length)
    throw new Error(
      'Guidance contains reserved Atlas section markers. Remove them from the authored rules or pack.',
    )
  return `<!-- atlas:begin sha256=${sha256(body)} -->\n${body}${end}`
}

export const geminiImport = section('@AGENTS.md\n')

export const scopeClaudeBridge = '<!-- Atlas scope bridge -->\n@AGENTS.md\n'

function rulesLabel(scope: Scope, folder?: string) {
  if (folder !== undefined) return `.atlas/scopes/${folder}`
  return scope === 'user' ? '~/.atlas/rules' : '.atlas/rules'
}

export function scopeRules(
  root: string,
  folder: string,
  nestedScopes: readonly string[] = [],
) {
  const label = rulesLabel('project', folder)
  const directory = writePath(root, join(root, label), false)
  const projectFolder = writePath(root, join(root, folder), false)
  return readRules(directory, label, undefined, {
    projectFolder,
    nestedScopes: nestedScopes
      .filter((path) => path.startsWith(folder + '/'))
      .map((path) => path.slice(folder.length + 1).split('/')[0]!),
  })
}

function containsScopeRules(directory: string): boolean {
  let found = false
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    const info = stat(path)
    if (info?.isSymbolicLink())
      throw new Error(
        `Expected a regular file at ${path}. Links are unsupported.`,
      )
    if (info?.isDirectory()) {
      if (containsScopeRules(path)) found = true
    } else if (name.endsWith('.md')) {
      if (!info?.isFile() || info.nlink !== 1)
        throw new Error(
          `Expected a regular file with a single link at ${path}.`,
        )
      found = true
    }
  }
  return found
}

function readRules(
  directory: string,
  label: string,
  scaffold?: { name: string; value: string },
  scope?: { projectFolder: string; nestedScopes: string[] },
) {
  const entry = stat(directory)
  if (entry && !entry.isDirectory())
    throw new Error(`${label} must be a real directory. Links are unsupported.`)
  const names = entry ? readdirSync(directory).sort() : []
  const rules = new Map<string, string>()
  for (const name of names) {
    const path = join(directory, name)
    const info = stat(path)
    if (info?.isDirectory()) {
      // A nested project folder can have its own rule directory in the same tree.
      if (
        scope &&
        (scope.nestedScopes.includes(name) ||
          stat(join(scope.projectFolder, name))?.isDirectory() ||
          containsScopeRules(path))
      )
        continue
      throw new Error(
        `Expected a regular file at ${path}. Rule directories are flat. Use .atlas/scopes/<path>/ for a project's per-path rules.`,
      )
    }
    if (info?.isSymbolicLink())
      throw new Error(
        `Expected a regular file at ${path}. Links are unsupported.`,
      )
    if (!name.endsWith('.md')) continue
    if (!info?.isFile())
      throw new Error(
        `Expected a regular file at ${path}. Links are unsupported.`,
      )
    if (info.nlink > 1)
      throw new Error(
        `Rule ${path} must have a single link. Hard links are unsupported.`,
      )
    rules.set(name, readFileSync(path, 'utf8'))
  }
  if (scaffold && !rules.has(scaffold.name))
    rules.set(scaffold.name, scaffold.value)
  return [...rules.keys()]
    .sort()
    .map((name) => ({ file: `${label}/${name}`, text: rules.get(name)! }))
}

function codeSpan(path: string) {
  const longestRun = Math.max(
    0,
    ...[...path.matchAll(/`+/g)].map(([run]) => run.length),
  )
  const fence = '`'.repeat(longestRun + 1)
  const content = longestRun > 0 || path !== path.trim() ? ` ${path} ` : path
  return `${fence}${content}${fence}`
}

export function renderGuidance(
  root: string,
  resolved: Record<string, Selection>,
  scope: Scope,
  options: {
    scaffold?: { name: string; value: string }
    folders?: string[]
    folder?: string
    nestedScopes?: string[]
  } = {},
) {
  const { scaffold, folders, folder } = options
  const label = rulesLabel(scope, folder)
  const rules =
    folder === undefined
      ? readRules(join(root, '.atlas', 'rules'), label, scaffold)
      : scopeRules(root, folder, options.nestedScopes)
  const packs = Object.entries(resolved).map(
    ([name, { pack }]) =>
      `<!-- pack: ${name}@${pack.version} -->\n\n${normalize(pack.markdown).trim()}`,
  )
  const source = scope === 'user' ? '~/.atlas/atlas.json' : 'atlas.json'
  const command = scope === 'user' ? 'atlas sync --scope user' : 'atlas sync'
  const origin = folder === undefined ? 'from' : `for ${codeSpan(folder)} from`
  const priority =
    folder === undefined ? label : '.atlas/scopes for this folder'
  const preamble = [
    `Generated by Atlas ${origin} ${label} and the packs pinned in ${source}. Edit those, then run ${command}.`,
    `Rules from ${priority} take precedence over any pack rule they contradict.`,
    `Order: ${scope === 'user' ? 'personal' : folder === undefined ? 'project' : 'scope'} rules, then pack rules.`,
  ].join('\n')
  const index = folders?.length
    ? [
        '## Scoped rules',
        '',
        ...folders.map(
          (path) =>
            `- Before editing files under ${codeSpan(path + '/')}, read ${codeSpan(path + '/AGENTS.md')}.`,
        ),
      ].join('\n')
    : undefined
  return section(
    [
      preamble,
      ...(index === undefined ? [] : [index]),
      ...rules.map(
        ({ file, text }) =>
          `<!-- rules: ${file} -->\n\n${normalize(text).trim()}`,
      ),
      ...packs,
    ].join('\n\n') + '\n',
  )
}

function readSection(
  content: Buffer,
  file: string,
  scope: Scope,
  folder?: string,
) {
  // Latin-1 gives the marker scan byte offsets, including when authored text
  // contains multibyte characters or bytes that cannot be decoded as UTF-8.
  const text = content.toString('latin1')
  const offset = bomLength(content)
  const markers = markerLines(text.slice(offset))
  if (markers.length === 0) return undefined
  const [first, last] = markers
  const opening = first && begin.exec(first[0])
  if (markers.length !== 2 || !opening || last?.[0] !== end) {
    throw new Error(`Duplicate or unbalanced Atlas section markers in ${file}.`)
  }
  const start = first!.index + offset
  const bodyStart = text.indexOf('\n', start) + 1
  const endStart = last.index + offset
  const finish = endStart + end.length
  if (
    sha256(
      Buffer.from(normalize(text.slice(bodyStart, endStart)), 'latin1'),
    ) !== opening[1]
  ) {
    throw new Error(
      `The Atlas section in ${file} was edited. Move those edits into ${rulesLabel(scope, folder)}/*.md, then run atlas sync${scope === 'user' ? ' --scope user' : ''}.`,
    )
  }
  return { start, finish }
}

export type GuidanceTarget = {
  path: string
  file: string
  section: string
  boundary?: string
  whole?: boolean
  folder?: string
}

function bomLength(bytes: Buffer) {
  return bytes.subarray(0, bom.length).equals(bom) ? bom.length : 0
}

export function planGuidance(
  { file, section: expected, whole, folder }: GuidanceTarget,
  bytes: Buffer | undefined,
  scope: Scope,
  migrating = false,
) {
  const current = bytes ?? Buffer.alloc(0)
  const offset = bomLength(current)
  const location = readSection(current, file, scope, folder)
  if (
    whole &&
    current.length > offset &&
    (!location ||
      location.start !== offset ||
      !/^(?:\r?\n)?$/.test(
        current.subarray(location.finish).toString('latin1'),
      ))
  ) {
    throw new Error(
      `${file} is reserved for Atlas guidance. Move local instructions to a separate rule file, then run atlas sync --scope user.`,
    )
  }
  const originalSection = location
    ? current.subarray(location.start, location.finish)
    : current
  const newline = /\r?\n/.exec(originalSection.toString('latin1'))?.[0] ?? '\n'
  const rendered = Buffer.from(expected.replaceAll('\n', newline))
  const authored = current.subarray(offset, location?.start ?? current.length)
  const removeRouter =
    migrating && normalize(authored.toString('latin1')) === oldRouter
  const prefix = removeRouter
    ? current.subarray(0, offset)
    : current.subarray(0, location?.start ?? current.length)
  if (location) {
    if (
      !removeRouter &&
      current.subarray(location.start, location.finish).equals(rendered)
    )
      return undefined
    return Buffer.concat([prefix, rendered, current.subarray(location.finish)])
  }
  const gap =
    prefix.length === offset ||
    /\r?\n[ \t]*\r?\n$/.test(prefix.toString('latin1'))
      ? ''
      : prefix.at(-1) === 10
        ? newline
        : newline + newline
  return Buffer.concat([
    prefix,
    Buffer.from(gap),
    rendered,
    Buffer.from(newline),
  ])
}

export type SectionInsertion = { prefix: string; gap: string; newline: string }

export function sectionInsertion(
  current: Buffer | undefined,
  rendered: Buffer,
  file: string,
  folder: string,
): SectionInsertion | undefined {
  const prefix = current ?? Buffer.alloc(0)
  if (readSection(prefix, file, 'project', folder)) return
  const { start, finish } = readSection(rendered, file, 'project', folder)!
  return {
    prefix: sha256(prefix),
    gap: rendered.subarray(prefix.length, start).toString('latin1'),
    newline: rendered.subarray(finish).toString('latin1'),
  }
}

export function removeScopedSection(
  current: Buffer,
  file: string,
  folder: string,
  insertion?: SectionInsertion,
) {
  const location = readSection(current, file, 'project', folder)
  if (!location) return current
  let prefix = current.subarray(0, location.start)
  let suffix = current.subarray(location.finish)
  if (insertion) {
    const original = prefix.subarray(0, prefix.length - insertion.gap.length)
    if (
      prefix.subarray(original.length).toString('latin1') === insertion.gap &&
      sha256(original) === insertion.prefix
    ) {
      prefix = original
      if (
        suffix.subarray(0, insertion.newline.length).toString('latin1') ===
        insertion.newline
      )
        suffix = suffix.subarray(insertion.newline.length)
    }
  }
  return Buffer.concat([prefix, suffix])
}

export function hasLegacyLink(current: Buffer) {
  // Section validation belongs to the guidance diagnostic.
  const authoredText = current
    .toString('latin1')
    .replace(/^<!-- atlas:begin[^\r\n]*\r?\n[\s\S]*?^<!-- atlas:end -->/gm, '')
  let linked = false
  Bun.markdown.render(authoredText, {
    link: (text, { href }) => {
      if (href === '.atlas/AGENTS.md' || href === './.atlas/AGENTS.md')
        linked = true
      return text
    },
  })
  return linked
}

export function hasClaudeImport(markdown: string, nested: boolean) {
  const active = Bun.markdown.render(markdown, {
    code: () => ' ',
    codespan: () => ' ',
    html: () => ' ',
    image: () => ' ',
    paragraph: (text) => text + '\n',
    heading: (text) => text + '\n',
  })
  const matches = active.matchAll(/(?:^|\s)@([^\s]+)/g)
  const expected = nested ? '../AGENTS.md' : 'AGENTS.md'
  return [...matches].some(
    ([, path]) => path?.replace(/^\.\//, '') === expected,
  )
}

export function codexConfig(raw: Buffer | undefined, file: string) {
  const content = raw ?? Buffer.alloc(0)
  const offset = bomLength(content)
  let toml: string
  try {
    toml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      content.subarray(offset),
    )
  } catch (error) {
    throw new Error(
      `${file} is not valid UTF-8. Save it as UTF-8 before running Atlas.`,
      { cause: error },
    )
  }
  const config = Bun.TOML.parse(toml) as Record<string, unknown>
  if (Object.hasOwn(config, 'project_doc_max_bytes')) {
    const bytes = config.project_doc_max_bytes
    // Bun returns the same JS number for TOML integers and integral floats.
    // A second parse locates a float assignment in the top-level table without
    // mistaking nested profiles or multiline strings for that assignment.
    const float =
      /^([ \t]*(?:"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|[A-Za-z0-9_-]+)[ \t]*=[ \t]*)[+-]?[0-9_]+(?:\.|[eE])[0-9_+eE-]*/gm
    const probe = toml.replace(float, '$1false')
    const isFloat =
      probe !== toml &&
      (Bun.TOML.parse(probe) as Record<string, unknown>)
        .project_doc_max_bytes === false
    if (
      typeof bytes !== 'number' ||
      !Number.isInteger(bytes) ||
      bytes < 0 ||
      isFloat
    ) {
      return { invalid: true }
    }
    return { bytes }
  }
  const newline = toml.includes('\r\n') ? '\r\n' : '\n'
  return {
    replacement: Buffer.concat([
      content.subarray(0, offset),
      Buffer.from('project_doc_max_bytes = 65536' + newline),
      content.subarray(offset),
    ]),
  }
}
