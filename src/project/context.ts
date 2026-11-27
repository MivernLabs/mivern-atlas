import { resolve, join, relative, isAbsolute, sep } from 'node:path'
import { type Scope, userHome } from '../hosts/index.ts'
import { portablePath, shellWord, writePath } from '../files/index.ts'

export type ProjectContext = {
  readonly cwd: string
  readonly root: string
  readonly directory: string
  readonly manifest: string
  readonly lockfile: string
  readonly cache: string
  readonly scope: Scope
  readonly homeOverride: string | undefined
  readonly beforeGuidanceRename: ((path: string) => void) | undefined
}

export function createProject(
  root: string,
  scope: Scope = 'project',
  home?: string,
  beforeGuidanceRename?: (path: string) => void,
): ProjectContext {
  const cwd = resolve(root)
  const projectRoot = scope === 'user' ? userHome(home) : cwd
  const directory = join(projectRoot, '.atlas')
  const config = scope === 'user' ? directory : projectRoot

  return {
    cwd,
    root: projectRoot,
    directory,
    manifest: join(config, 'atlas.json'),
    lockfile: join(config, 'atlas.lock.json'),
    cache: join(directory, 'cache'),
    scope,
    homeOverride: home,
    beforeGuidanceRename,
  }
}

export function label(context: ProjectContext, path: string): string {
  const route = relative(context.root, path)

  if (context.scope === 'project') return portablePath(route)

  const outside =
    isAbsolute(route) || route === '..' || route.startsWith(`..${sep}`)

  return portablePath(outside ? path : `~/${route}`)
}

export function initCommand(context: ProjectContext): string {
  return context.scope === 'user'
    ? 'atlas init --scope user'
    : 'atlas init in the project root'
}

export function scopeFlags(context: ProjectContext): string {
  return context.scope === 'user'
    ? ` --scope user${context.homeOverride === undefined ? '' : ` --home ${shellWord(portablePath(context.homeOverride))}`}`
    : ''
}

export function destination(context: ProjectContext, path: string): string {
  return writePath(context.root, path, context.scope === 'user')
}
