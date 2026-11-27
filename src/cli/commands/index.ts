import { type ProjectContext } from '../../project/index.ts'
import { type Invocation } from '../arguments.ts'
import { runInit } from './init.ts'
import { runAdd } from './add.ts'
import { runRemove } from './remove.ts'
import { runScope } from './scope.ts'
import { runSource } from './source.ts'
import { runHosts } from './hosts.ts'
import { runSkill } from './skill.ts'
import { runSync } from './sync.ts'
import { runUpdate } from './update.ts'
import { runDoctor } from './doctor.ts'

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
): void | Promise<void> {
  return handlers[invocation.command.name](invocation, project)
}
