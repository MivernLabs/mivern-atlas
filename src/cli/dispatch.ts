import { withProgress, type RunWithProgress } from '../output/index.ts'
import { type ProjectContext } from '../project/index.ts'
import { runCompletion } from './completion/index.ts'
import { type Invocation } from './arguments.ts'
import {
  runInit,
  runImport,
  runAdd,
  runRemove,
  runScope,
  runSource,
  runHosts,
  runPacks,
  runPack,
  runRules,
  runSkill,
  runSync,
  runUpdate,
  runDoctor,
  runExplain,
} from './commands/index.ts'

const handlers = {
  init: runInit,
  import: runImport,
  add: runAdd,
  remove: runRemove,
  scope: runScope,
  source: runSource,
  hosts: runHosts,
  packs: runPacks,
  pack: runPack,
  rules: runRules,
  skill: runSkill,
  sync: runSync,
  update: runUpdate,
  doctor: runDoctor,
  explain: runExplain,
  completion: runCompletion,
}

export function runCommand(
  invocation: Invocation,
  project: ProjectContext,
  started: number,
  signal: AbortSignal,
): void | Promise<void> {
  const { values } = invocation

  const enabled =
    invocation.command.name !== 'explain' &&
    !values.json &&
    !values['dry-run'] &&
    !values.offline &&
    !values.check &&
    !values.diff

  const progress: RunWithProgress = (run) =>
    withProgress({ signal, enabled }, run)

  return handlers[invocation.command.name](
    invocation,
    project,
    started,
    progress,
    signal,
  )
}
