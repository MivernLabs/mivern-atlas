import { join } from 'node:path'
import { mark, type OutputLine } from '../output/index.ts'
import { hosts as registry, skillDirs } from '../hosts/index.ts'
import {
  type SkillHost,
  type InstallPath,
  type SkillSelection,
} from './state/index.ts'

export type SyncHosts = {
  hosts: SkillHost[]
  machineHosts?: SkillHost[]
  skip?: OutputLine
}

// The hosts a personal selection with explicit --host options has copies for
// on this machine. Only this machine's install records count. Routes in the
// lock, including those of older versions, travel with a cloned profile.
function recordedHosts(
  name: string,
  selection: SkillSelection,
  installs: InstallPath[] | undefined,
): SkillHost[] {
  const routes = (installs ?? []).map(({ requested }) => join(requested))

  return registry
    .filter(
      (host) =>
        selection.hosts.includes(host.id) &&
        skillDirs(host, 'user').some((dir) => routes.includes(join(dir, name))),
    )
    .map(({ id }) => id)
}

// The hosts sync installs a selection for. A project selection names its
// hosts. A personal selection without explicit hosts follows the active hosts:
// the profile's hosts array, or detection when the profile has none. A
// personal selection with explicit hosts installs for those that are active
// and for those this machine already installed.
export function syncHosts(options: {
  name: string
  selection: SkillSelection
  installs: InstallPath[] | undefined
  active: SkillHost[] | undefined
  profile: boolean
}): SyncHosts {
  const { name, selection, installs, active, profile } = options

  if (active === undefined) return { hosts: selection.hosts }

  if (!selection.fixedHosts) {
    const portable = profile || selection.hosts.length === 0

    return portable
      ? { hosts: active, machineHosts: active }
      : { hosts: selection.hosts }
  }

  const recorded = recordedHosts(name, selection, installs)

  const hosts = selection.hosts.filter(
    (id) => active.includes(id) || recorded.includes(id),
  )

  if (hosts.length === 0) {
    return {
      hosts,
      skip: [
        mark('warning', 'Skipped'),
        ' ',
        mark('bold', name),
        `: its hosts (${selection.hosts.join(', ')}) are not active on this machine.`,
      ],
    }
  }

  return { hosts, machineHosts: [...new Set([...active, ...hosts])] }
}
