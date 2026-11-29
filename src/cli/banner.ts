import { version } from '../../package.json'
import {
  brandColor,
  isUnicodeSupported,
  terminalSymbols,
  writeStderr,
  writeStdoutLine,
} from '../terminal/index.ts'
import { atlasBanner } from './atlas-banner.ts'

export const tagline = 'versioned rules and skills for every coding agent'

export function writeBanner(destination: 'stdout' | 'stderr'): void {
  const stream = process[destination]

  if (!stream.isTTY || !isUnicodeSupported()) return

  const paint = brandColor(stream)
  const banner = atlasBanner.replace('■', paint?.('■') ?? '■')

  if (destination === 'stderr') writeStderr(banner)
  else writeStdoutLine(banner.slice(0, -1))
}

export function writeVersionBanner(): boolean {
  if (!process.stdout.isTTY) return false

  writeBanner('stdout')

  writeStdoutLine(
    `${brandColor(process.stdout)?.('■') ?? '[atlas]'} atlas ${version} ${terminalSymbols().info} ${tagline}`,
  )

  return true
}
