import { version } from '../../package.json'
import { type ProjectReport } from '../project/index.ts'
import {
  brandColor,
  terminalSymbols,
  writeStderrLine,
  writeStdoutLine,
} from '../terminal/index.ts'
import { writeStatusLines } from './status.ts'
import { atlasBanner } from './atlas-banner.ts'

function brandMark(paint?: (text: string) => string): string {
  return paint?.('■') ?? '[atlas]'
}

export function writeVersionBrand(): boolean {
  if (process.stdout.isTTY !== true) return false

  const paint = brandColor(process.stdout)
  const banner = paint?.(atlasBanner) ?? ''
  const separator = terminalSymbols().info

  writeStdoutLine(
    `${banner}${brandMark(paint)} atlas ${version} ${separator} versioned rules and skills for supported coding agents`,
  )

  return true
}

export function writeProjectReport(
  report: ProjectReport,
  started: number,
): void {
  const { packs, hosts } = report.counts
  const mark = brandMark(brandColor(process.stderr))
  const separator = terminalSymbols().info

  writeStderrLine(
    `${mark} atlas ${version} ${separator} ${packs} packs pinned ${separator} ${hosts} hosts`,
  )

  writeStatusLines(report.lines)

  writeStderrLine(
    `${mark} done in ${((performance.now() - started) / 1000).toFixed(1)} s`,
  )
}
