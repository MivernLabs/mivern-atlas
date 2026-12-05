import { readStateBytes } from '../../files/index.ts'
import {
  type ProjectContext,
  destination as projectDestination,
} from '../context.ts'
import { type InitAttributes } from '../init-attributes.ts'
import { raceMessage } from './failure.ts'
import { type Stage, type Step } from './guidance.ts'

export function stageAttributes(
  context: ProjectContext,
  { path, destination, file, current, value }: InitAttributes,
  stage: Stage,
): Step {
  const beforePublish = () => {
    const latest = readStateBytes(path, file)

    if (
      projectDestination(context, path) !== destination ||
      (current === undefined ? latest !== undefined : !latest?.equals(current))
    )
      throw new Error(raceMessage(file))
  }

  beforePublish()
  const staged = stage(destination, 'replace', current)
  staged.write(value)

  return { staged, file, beforePublish }
}
