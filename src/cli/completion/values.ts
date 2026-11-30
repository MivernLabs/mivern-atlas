import { parseArgs } from 'node:util'
import { portablePath } from '../../files/index.ts'
import { hosts } from '../../hosts/index.ts'
import {
  createProject,
  projectCandidates,
  type Candidate,
  type ProjectCompletion,
} from '../../project/index.ts'
import { parseOptions } from '../options.ts'

export function completionPathPrefix(prefix: string): string {
  return process.platform === 'win32'
    ? portablePath(prefix)
    : prefix.replaceAll('\\', '/')
}

export function valueCandidates(words: string[], current: string) {
  const { values, positionals } = parseArgs({
    args: words,
    options: parseOptions,
    allowPositionals: true,
    strict: false,
  })

  const scope = values.scope ?? 'project'

  const path =
    typeof values.path === 'string' ? portablePath(values.path) : undefined

  const home = typeof values.home === 'string' ? values.home : undefined

  return (kind: ProjectCompletion | 'host' | 'scope'): Candidate[] => {
    if (kind === 'host') {
      return [
        { value: 'all', description: 'All hosts' },
        ...hosts.map(({ id, name }) => ({ value: id, description: name })),
      ]
    }

    if (kind === 'scope') {
      return [
        { value: 'project', description: 'Current project' },
        { value: 'user', description: 'Personal profile' },
      ]
    }

    if (scope !== 'project' && scope !== 'user') return []
    if (scope === 'user' && (kind === 'paths' || path !== undefined)) return []

    const context = createProject(process.cwd(), scope, home)

    const prefix =
      kind === 'paths'
        ? completionPathPrefix(
            current.startsWith('--path=') ? current.slice(7) : current,
          )
        : current

    const choices = projectCandidates(context, kind, prefix, path)

    // The remaining positionals in add and update are other pack names.
    return kind === 'add' || kind === 'update'
      ? choices.filter(({ value }) => !positionals.slice(1).includes(value))
      : choices
  }
}

export type ValueCandidates = ReturnType<typeof valueCandidates>
