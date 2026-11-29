import { type ProjectContext } from '../project/index.ts'
import { type Invocation } from './arguments.ts'
import {
  runInit,
  runAdd,
  runRemove,
  runScope,
  runSource,
  runHosts,
  runSkill,
  runSync,
  runUpdate,
  runDoctor,
} from './commands/index.ts'

const handlers = {
  init: runInit,
  add: runAdd,
  remove: runRemove,
  scope: runScope,
  source: runSource,
  hosts: runHosts,
  skill: runSkill,
  sync: runSync,
  update: runUpdate,
  doctor: runDoctor,
}

export function runCommand(
  invocation: Invocation,
  project: ProjectContext,
  started: number,
): void | Promise<void> {
  return handlers[invocation.command.name](invocation, project, started)
}
