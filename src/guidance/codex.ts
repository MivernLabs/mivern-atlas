import { portablePath } from '../files/index.ts'
import { bomLength } from './sections.ts'

export function codexConfig(raw: Buffer | undefined, file: string) {
  const content = raw ?? Buffer.alloc(0)
  const offset = bomLength(content)
  let toml: string

  try {
    toml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      content.subarray(offset),
    )
  } catch (error) {
    throw new Error(
      `${portablePath(file)} is not valid UTF-8. Save it as UTF-8 before running Atlas.`,
      { cause: error },
    )
  }

  const config = Bun.TOML.parse(toml) as Record<string, unknown>

  if (Object.hasOwn(config, 'project_doc_max_bytes')) {
    const bytes = config.project_doc_max_bytes

    // Bun returns the same JS number for TOML integers and integral floats.
    // A second parse locates a float assignment in the top-level table without
    // mistaking nested profiles or multiline strings for that assignment.
    const float =
      /^([ \t]*(?:"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|[A-Za-z0-9_-]+)[ \t]*=[ \t]*)[+-]?[0-9_]+(?:\.|[eE])[0-9_+eE-]*/gm

    const probe = toml.replace(float, '$1false')

    const isFloat =
      probe !== toml &&
      (Bun.TOML.parse(probe) as Record<string, unknown>)
        .project_doc_max_bytes === false

    if (
      typeof bytes !== 'number' ||
      !Number.isInteger(bytes) ||
      bytes < 0 ||
      isFloat
    ) {
      return { invalid: true }
    }

    return { bytes }
  }

  const newline = toml.includes('\r\n') ? '\r\n' : '\n'

  const added = 'project_doc_max_bytes = 65536' + newline

  return {
    added,
    replacement: Buffer.concat([
      content.subarray(0, offset),
      Buffer.from(added),
      content.subarray(offset),
    ]),
  }
}
