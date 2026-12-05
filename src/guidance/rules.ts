import { join } from 'node:path'
import { type Scope } from '../hosts/index.ts'
import {
  portablePath,
  writePath,
  stat,
  statForRead,
  readStateDirectory,
  readStateText,
} from '../files/index.ts'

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
<!-- Name each pack rule this project replaces and state the replacement. Use atlas rules disable for a pack section that does not apply. -->
`

export function rulesLabel(scope: Scope, folder?: string): string {
  if (folder !== undefined) return `.atlas/scopes/${folder}`

  return scope === 'user' ? '~/.atlas/rules' : '.atlas/rules'
}

export function rootRules(
  root: string,
  scope: Scope,
  scaffold?: { name: string; value: string },
): { file: string; text: string }[] {
  return readRules(join(root, '.atlas', 'rules'), rulesLabel(scope), scaffold)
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

  // A folder or entry that disappears while Atlas reads it counts as absent.
  for (const name of readStateDirectory(directory) ?? []) {
    const path = join(directory, name)
    const info = statForRead(path)

    if (info === undefined) continue

    if (info.isSymbolicLink())
      throw new Error(
        `Expected a regular file at ${portablePath(path)}. Links are unsupported.`,
      )

    if (info.isDirectory()) {
      if (containsScopeRules(path)) found = true
    } else if (name.endsWith('.md')) {
      if (!info.isFile() || info.nlink !== 1)
        throw new Error(
          `Expected a regular file with a single link at ${portablePath(path)}.`,
        )

      found = true
    }
  }

  return found
}

export function ruleDirectoryEntry(
  directory: string,
  label: string,
): ReturnType<typeof statForRead> {
  const entry = statForRead(directory, 'directory')

  if (entry && !entry.isDirectory())
    throw new Error(
      `${portablePath(label)} must be a real directory. Links are unsupported.`,
    )

  return entry
}

export function readRules(
  directory: string,
  label: string,
  scaffold?: { name: string; value: string },
  scope?: { projectFolder: string; nestedScopes: string[] },
) {
  const entry = ruleDirectoryEntry(directory, label)
  const names = entry ? readStateDirectory(directory) : undefined
  const rules = new Map<string, string>()

  for (const name of names?.sort() ?? []) {
    const path = join(directory, name)
    const info = statForRead(path)

    if (info === undefined) continue

    if (info.isDirectory()) {
      // A nested project folder can have its own rule directory in the same tree.
      if (
        scope &&
        (scope.nestedScopes.includes(name) ||
          stat(join(scope.projectFolder, name))?.isDirectory() ||
          containsScopeRules(path))
      )
        continue

      // The folder can disappear while the scan reads it. Then it is absent.
      if (statForRead(path) === undefined) continue

      throw new Error(
        `Expected a regular file at ${portablePath(path)}. Rule directories are flat. Use .atlas/scopes/<path>/ for a project's per-path rules.`,
      )
    }

    if (info.isSymbolicLink())
      throw new Error(
        `Expected a regular file at ${portablePath(path)}. Links are unsupported.`,
      )
    if (!name.endsWith('.md')) continue
    if (!info.isFile())
      throw new Error(
        `Expected a regular file at ${portablePath(path)}. Links are unsupported.`,
      )
    if (info.nlink > 1)
      throw new Error(
        `Rule ${portablePath(path)} must have a single link. Hard links are unsupported.`,
      )

    const text = readStateText(path)

    if (text === undefined) continue

    rules.set(name, text)
  }

  if (scaffold && !rules.has(scaffold.name))
    rules.set(scaffold.name, scaffold.value)

  return [...rules.keys()]
    .sort()
    .map((name) => ({ file: `${label}/${name}`, text: rules.get(name)! }))
}
