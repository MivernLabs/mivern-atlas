import { escapeHidden } from '../../guidance/index.ts'
import {
  mark,
  quantity,
  renderLine,
  renderStatusLine,
  toned,
} from '../../output/index.ts'
import {
  createStyle,
  terminalSymbols,
  writeStdoutLine,
} from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import {
  type Diagnostic,
  type ProjectContext,
  doctorProject,
} from '../../project/index.ts'

const levelTone = {
  ok: 'success',
  info: 'info',
  warn: 'warning',
  fail: 'error',
} as const

export async function runDoctor(
  { values, scope }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const diagnostics = await doctorProject(project)
  const failed = diagnostics.filter((item) => !item.ok).length

  if (values.json) {
    const json = diagnostics.map(({ action, ...item }) => {
      const text = action === undefined ? undefined : renderLine(action)
      const message = renderLine(item.message)

      return {
        ...item,
        message: text === undefined ? message : `${message} ${text}`,
        ...(text === undefined ? {} : { action: text }),
      }
    })

    writeStdoutLine(JSON.stringify(json, null, 2))
  } else {
    printDiagnostics(diagnostics, scope, failed)
  }

  process.exitCode = failed ? 1 : 0
}

function printDiagnostics(
  diagnostics: readonly Diagnostic[],
  scope: Invocation['scope'],
  failed: number,
): void {
  const style = createStyle(process.stdout)
  const symbols = terminalSymbols()

  const fileWidth = diagnostics.reduce(
    (width, { file }) => Math.max(width, Bun.stringWidth(escapeHidden(file))),
    0,
  )

  const indent = ' '.repeat(2 + Bun.stringWidth(symbols.ok) + 1 + fileWidth + 2)

  writeStdoutLine(
    `${style.bold('Atlas doctor')} ${style.hint(symbols.info)} ${scope}\n`,
  )

  for (const { file, level, message, action } of diagnostics) {
    const visible = escapeHidden(file)
    const gap = ' '.repeat(fileWidth - Bun.stringWidth(visible) + 2)

    const label = renderStatusLine(
      toned(levelTone[level], [mark('path', visible)]),
      style,
    )

    writeStdoutLine(`  ${label}${gap}${renderLine(message, style)}`)

    if (action !== undefined) {
      writeStdoutLine(
        `${indent}${style.hint(symbols.next)} ${renderLine(action, style)}`,
      )
    }
  }

  const failures = `${failed} failed`
  const warnings = diagnostics.filter(({ level }) => level === 'warn').length
  const passes = `${diagnostics.length - failed - warnings} passed`

  const summary = [
    failed ? style.error(failures) : failures,
    ...(warnings ? [style.warning(quantity(warnings, 'warning'))] : []),
    style.success(passes),
  ]

  writeStdoutLine(`\n${summary.join(` ${style.hint(symbols.info)} `)}`)
}
