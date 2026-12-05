import { readStateBytes, writePath } from '../../files/index.ts'
import { type ProjectContext } from '../context.ts'
import { type InitAttributes } from '../init-attributes.ts'
import { raceMessage } from './failure.ts'
import { type Stage, type Step } from './guidance.ts'

export function stageAttributes(
  context: ProjectContext,
  { path, destination, file, current, value }: InitAttributes,
  stage: Stage,
): Step {
  // During a busy retry the staged replace still holds its own second link
  // to .gitattributes, which originalLink names.
  const beforePublish = (originalLink?: string) => {
    const latest = readStateBytes(path, file)
    const user = context.scope === 'user'

    if (
      writePath(context.root, path, user, { originalLink }) !== destination ||
      (current === undefined ? latest !== undefined : !latest?.equals(current))
    )
      throw new Error(raceMessage(file))
  }

  beforePublish()
  const staged = stage(destination, 'replace', current)
  staged.write(value)

  return { staged, file, beforePublish }
}
