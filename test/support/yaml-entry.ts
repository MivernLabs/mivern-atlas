import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'bun:test'
import { entryHash } from '../../src/mcp-management/installs.ts'
import { writeYamlEntry } from '../../src/mcp-management/yaml/index.ts'

export const tools = {
  enabled: true,
  type: 'stdio',
  cmd: 'node',
  args: ['tools.js'],
}

// Writes one extensions entry into a fresh temp file and returns the bytes.
export function yamlEntryWriter(): (
  text: string | undefined,
  value: Record<string, unknown> | undefined,
  installed?: unknown,
  name?: string,
) => string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-yaml-')))
  const signal = new AbortController().signal
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  return (text, value, installed, name = 'tools') => {
    const root = mkdtempSync(join(folder, 'case-'))
    const file = join(root, 'config.yaml')

    if (text !== undefined) writeFileSync(file, text)

    writeYamlEntry({
      root,
      user: false,
      file,
      change: { key: 'extensions', name, value },
      installedSha256:
        installed === undefined ? undefined : entryHash(installed),
      signal,
    })

    return readFileSync(file, 'utf8')
  }
}
