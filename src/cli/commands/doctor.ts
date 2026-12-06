import { escapeHidden } from '../../guidance/index.ts'
import {
  mark,
  type OutputLine,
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
    const json = diagnostics.map(({ action, recovery, ...item }) => {
      const text = action === undefined ? undefined : renderLine(action)
      const message = renderLine(item.message)

      return {
        ...item,
        message: text === undefined ? message : `${message} ${text}`,
        ...(text === undefined ? {} : { action: text }),
        ...(recovery && {
          ...(recovery.why && { why: recovery.why }),
          next: recovery.next.map((step) =>
            typeof step === 'string' ? step : renderLine(step),
          ),
        }),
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
  const continuation = indent + ' '.repeat(Bun.stringWidth(symbols.next) + 1)

  const writeStep = (step: OutputLine): void => {
    const text = renderLine(step, style).replaceAll('\n', `\n${continuation}`)
    writeStdoutLine(`${indent}${style.hint(symbols.next)} ${text}`)
  }

  writeStdoutLine(
    `${style.bold('Atlas doctor')} ${style.hint(symbols.info)} ${scope}\n`,
  )

  for (const { file, level, message, action, recovery } of diagnostics) {
    const visible = escapeHidden(file)
    const gap = ' '.repeat(fileWidth - Bun.stringWidth(visible) + 2)

    const label = renderStatusLine(
      toned(levelTone[level], [mark('path', visible)]),
      style,
    )

    let text = renderLine(message, style)

    if (recovery && level === 'fail') text = style.error(text)
    if (recovery && level === 'warn') text = style.warning(text)

    writeStdoutLine(`  ${label}${gap}${text}`)

    if (recovery?.why) writeStdoutLine(`${indent}${style.dim(recovery.why)}`)

    for (const step of recovery?.next ?? []) writeStep(step)

    if (action !== undefined) writeStep(action)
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
