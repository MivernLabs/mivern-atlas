import { portablePath } from '../files/index.ts'
import { hosts, type RegisteredHost } from '../hosts/index.ts'

const skillDirectories = [
  ...new Set(
    (hosts as readonly RegisteredHost[]).flatMap((host) => [
      ...host.projectSkillDirs,
      ...host.userSkillDirs,
      ...(host.additionalSkillDirs?.project ?? []),
      ...(host.additionalSkillDirs?.user ?? []),
    ]),
  ),
].map((directory) => directory.split('/'))

// Folder names that no component of a scope path may use.
export const reservedScopeFolders: ReadonlySet<string> = new Set([
  '.atlas',
  '.agents',
  '.claude',
  '.git',
  'node_modules',
])

export function validateScopePath(path: string, label?: string): void {
  const location = label === undefined ? '' : ` in ${label}`
  const components = path.toLowerCase().split('/')

  const invalidPart = components.some(
    (part) =>
      !part ||
      part === '.' ||
      part === '..' ||
      reservedScopeFolders.has(part) ||
      (process.platform === 'win32' &&
        (/[:<>|?*"]/.test(part) || /[. ]$/.test(part))),
  )

  if (
    components.some((_, index) =>
      skillDirectories.some((directory) =>
        directory.every((part, offset) => part === components[index + offset]),
      ),
    )
  ) {
    throw new Error(
      `Invalid scope path ${JSON.stringify(portablePath(path))}${location}. Choose a directory outside host skill directories.`,
    )
  }

  if (
    invalidPart ||
    /^[a-z]:/i.test(path) ||
    /[\\\x00-\x1f\x7f\u2028\u2029]/.test(path)
  ) {
    throw new Error(
      `Invalid scope path ${JSON.stringify(portablePath(path))}${location}. Use a normalized project-relative directory outside .atlas, .agents, .claude, .git and node_modules.`,
    )
  }
}
