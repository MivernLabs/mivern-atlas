import { parseArgs } from 'node:util'
import { portablePath } from '../../files/index.ts'
import { hosts } from '../../hosts/index.ts'
import {
  createProject,
  listSources,
  projectCandidates,
  ruleCandidates,
  type Candidate,
  type ProjectCompletion,
} from '../../project/index.ts'
import { pendingProposalIds } from '../../proposals/index.ts'
import { listSkills } from '../../skills/index.ts'
import { parseOptions } from '../options.ts'

export function completionPathPrefix(prefix: string): string {
  return process.platform === 'win32'
    ? portablePath(prefix)
    : prefix.replaceAll('\\', '/')
}

export async function valueCandidates(words: string[], current: string) {
  const { values, positionals, tokens } = parseArgs({
    args: words,
    options: parseOptions,
    allowPositionals: true,
    strict: false,
    tokens: true,
  })

  const scope = values.scope ?? 'project'

  const path =
    typeof values.path === 'string' ? portablePath(values.path) : undefined

  const home = typeof values.home === 'string' ? values.home : undefined

  const [command, action, pack, heading] = positionals

  const toggles =
    command === 'rules' && (action === 'enable' || action === 'disable')

  const validScope =
    scope === 'project' || (scope === 'user' && path === undefined)

  const last = tokens.at(-1)

  const pendingValue =
    last?.kind === 'option' &&
    last.index === words.length - 1 &&
    last.value === undefined &&
    Object.hasOwn(parseOptions, last.name) &&
    parseOptions[last.name as keyof typeof parseOptions].type === 'string'

  const completingOption =
    pendingValue ||
    (current.startsWith('-') &&
      !tokens.some(({ kind }) => kind === 'option-terminator'))

  const rules =
    toggles && validScope && heading === undefined && !completingOption
      ? await ruleCandidates(createProject(process.cwd(), scope, home), {
          path,
          action,
          pack,
          prefix: current,
        }).catch(() => [])
      : []

  return (
    kind:
      | ProjectCompletion
      | 'host'
      | 'scope'
      | 'rule'
      | 'proposal'
      | 'source alias'
      | 'skill update',
  ): Candidate[] => {
    if (kind === 'rule') return rules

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

    if (kind === 'proposal') {
      if (pack !== undefined || completingOption) return []

      try {
        return pendingProposalIds(context)
          .filter((id) => id.startsWith(current))
          .map((value) => ({ value }))
      } catch {
        return []
      }
    }

    if (kind === 'source alias' || kind === 'skill update') {
      try {
        return kind === 'source alias'
          ? listSources(context).map(([value]) => ({ value }))
          : listSkills(context.cwd, scope, home)
              .filter(({ name }) => !positionals.slice(2).includes(name))
              .map(({ name }) => ({ value: name }))
      } catch {
        return []
      }
    }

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

export type ValueCandidates = Awaited<ReturnType<typeof valueCandidates>>
