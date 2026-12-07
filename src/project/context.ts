import { resolve, join, relative, isAbsolute, sep } from 'node:path'
import {
  type OnProgress,
  type OutputPart,
  mark,
  scopedCommand,
  scopedCommandParts,
} from '../output/index.ts'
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
  return context.scope === 'project'
    ? portablePath(relative(context.root, path))
    : homePathLabel(context.root, path)
}

export function homePathLabel(home: string, path: string): string {
  const route = relative(home, path)

  const outside =
    isAbsolute(route) || route === '..' || route.startsWith(`..${sep}`)

  return portablePath(outside ? path : `~/${route}`)
}

// The step that creates this scope's profile or project, in plain text.
export function initCommand(context: ProjectContext): string {
  if (context.scope === 'project') return 'atlas init in the project root'

  return scopedCommand('atlas init', scopeFlags(context))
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

// A --path option quoted for the shell of this platform, or undefined when no
// word on one line can name folder. A folder starting with "-" follows
// --path= so the option parser does not read it as an option.
export function pathFlag(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const word = commandWord(folder, platform)

  if (word === undefined) return undefined

  return folder.startsWith('-') ? ` --path=${word}` : ` --path ${word}`
}

// An atlas scope remove command quoted for the shell of this platform, or
// undefined when no word on one line can name folder. A folder starting with
// "-" follows the option terminator so the parser reads it as a folder name.
// PowerShell consumes a bare -- itself, so Windows quotes '--'.
export function scopeRemoveCommand(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const word = commandWord(folder, platform)

  if (word === undefined) return undefined

  const end = platform === 'win32' ? "'--' " : '-- '

  return `atlas scope remove ${folder.startsWith('-') ? `${end}${word}` : word}`
}

// The command of a step that reruns Atlas in this scope, with --path when a
// project scope folder is given. When no word on one line can name the scope
// or home, the step names the options in words.
export function scopedStep(
  context: ProjectContext,
  command: string,
  folder?: string,
): OutputPart[] {
  const path = folder === undefined ? '' : pathFlag(folder)

  if (path === undefined)
    return [mark('command', command), ' with the same scope options']

  return scopedCommandParts(`${command}${path}`, scopeFlags(context))
}

export function destination(context: ProjectContext, path: string): string {
  return writePath(context.root, path, context.scope === 'user')
}
