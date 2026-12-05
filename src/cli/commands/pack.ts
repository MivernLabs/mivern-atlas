import { resolve } from 'node:path'
import { mark, quantity, toned } from '../../output/index.ts'
import { validateCatalog, type ProjectContext } from '../../project/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeErrorLines, writeStatusLines } from '../status.ts'

function terminalText(text: string): string {
  return text.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  )
}

export function runPack(
  { values, positionals }: Invocation,
  { cwd }: ProjectContext,
): void {
  const dir = positionals[2] ?? '.'
  const result = validateCatalog(resolve(cwd, dir))
  const { packs, skills, diagnostics, warnings } = result

  if (diagnostics.length) process.exitCode = 1

  if (values.json) {
    writeStdoutLine(JSON.stringify(result, null, 2))

    return
  }

  writeStatusLines(
    warnings.map(({ path, message, fix }) =>
      toned('warning', [
        mark('path', terminalText(path)),
        `  ${terminalText(message)}\n  ${fix}`,
      ]),
    ),
  )

  if (diagnostics.length) {
    writeErrorLines(
      diagnostics.map(({ path, message, fix }) =>
        toned('error', [
          mark('path', terminalText(path)),
          `  ${terminalText(message)}\n  ${fix}`,
        ]),
      ),
    )

    writeErrorLines([
      toned('error', [
        `Found ${quantity(diagnostics.length, 'problem')} in "`,
        mark('path', terminalText(dir)),
        '".',
      ]),
    ])

    return
  }

  writeStatusLines([
    toned('success', [
      `Validated ${quantity(packs.length, 'pack version')} and ${quantity(skills.length, 'skill')} in "`,
      mark('path', terminalText(dir)),
      '".',
    ]),
  ])
}
