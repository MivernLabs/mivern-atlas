import { resolve, join, relative, isAbsolute, sep } from 'node:path'
import { type OnProgress, type OutputPart, mark } from '../output/index.ts'
import { type Scope, userHome } from '../hosts/index.ts'
import { portablePath, commandWord, writePath } from '../files/index.ts'

export type ProjectContext = {
  readonly cwd: string
  readonly root: string
  readonly directory: string
  readonly manifest: string
  readonly lockfile: string
  readonly cache: string
  readonly scope: Scope
  readonly onProgress?: OnProgress | undefined
  readonly homeOverride: string | undefined
  readonly beforeGuidanceRename: ((path: string) => void) | undefined
  // Lets tests interrupt sync's retirement of a skill copy.
  readonly afterSkillRemove?: ((file: string) => void) | undefined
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

// The step that creates this scope's profile or project, in plain text.
export function initCommand(context: ProjectContext): string {
  if (context.scope === 'project') return 'atlas init in the project root'

  const flags = scopeFlags(context)

  return flags === undefined
    ? 'atlas init with the same scope and home options'
    : `atlas init${flags}`
}

// The flags that name this scope in a command Atlas prints, quoted for the
// shell of this platform, or undefined when no word on one line can name
// the home that --home named, as one that ends with a line break, or on
// Windows one that holds a character from 0x00 to 0x1F. The option parser
// reads a value that starts with "-" as an option, so such a home follows
// --home= in the same word. An empty home is --home= alone, because
// PowerShell's legacy argument mode drops an empty quoted argument.
export function scopeFlags(
  context: ProjectContext,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (context.scope !== 'user') return ''
  if (context.homeOverride === undefined) return ' --scope user'

  const value = portablePath(context.homeOverride)

  if (value === '') return ' --scope user --home='

  const home = commandWord(value, platform)

  if (home === undefined) return undefined

  const option = value.startsWith('-') ? `--home=${home}` : `--home ${home}`

  return ` --scope user ${option}`
}

// The command of a step that reruns Atlas in this scope. When no word on one
// line can name the home, the step names the options in words.
export function scopedStep(
  context: ProjectContext,
  command: string,
): OutputPart[] {
  const flags = scopeFlags(context)

  return flags === undefined
    ? [mark('command', command), ' with the same scope and home options']
    : [mark('command', `${command}${flags}`)]
}

export function destination(context: ProjectContext, path: string): string {
  return writePath(context.root, path, context.scope === 'user')
}
