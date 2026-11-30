import { quantity } from '../output/index.ts'
import { version } from '../../package.json'
import { type ProjectReport } from '../project/index.ts'
import {
  brandColor,
  terminalSymbols,
  writeStderrLine,
} from '../terminal/index.ts'
import { writeErrorLines, writeStatusLines } from './status.ts'

export function writeProjectReport(
  report: ProjectReport,
  started: number,
): void {
  const { packs, hosts } = report.counts
  const mark = brandColor(process.stderr)?.('■') ?? '[atlas]'
  const separator = terminalSymbols().info

  writeStderrLine(
    `${mark} atlas ${version} ${separator} ${quantity(packs, 'pack')} pinned ${separator} ${quantity(hosts, 'host')}`,
  )

  writeStatusLines(report.lines)

  if (writeReportFailure(report)) return

  const elapsed = (performance.now() - started) / 1000

  writeStderrLine(`${mark} done in ${elapsed.toFixed(elapsed < 1 ? 2 : 1)} s`)
}

// A run that wrote guidance while a skill failed prints the failure on
// stderr and exits with 1.
export function writeReportFailure(report: ProjectReport): boolean {
  if (report.failure === undefined) return false

  writeErrorLines(report.failure)
  process.exitCode = 1

  return true
}
