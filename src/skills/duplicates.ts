import { realpathSync, readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import {
  type PathValue,
  displayPath,
  stat,
  isUnresolvable,
} from '../files/index.ts'
import { type Diagnostic } from '../project/index.ts'
import {
  hosts,
  type RegisteredHost,
  skillDirs,
  legacyCodexSkillDirs,
  copilotHome,
} from '../hosts/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type SkillScope,
  type SkillHost,
  type SkillState,
} from './state/index.ts'
import { stagingPrefix } from './transactions.ts'
import { declaredSkillName } from './resources.ts'
import { checkObsolete } from './ownership.ts'

export function duplicateSkillDiagnostics(
  root: PathValue,
  scope: SkillScope,
  selected: SkillHost[],
  state: ReturnType<SkillState['read']>,
  home?: string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const scanned = new Map<string, { name: string; file: string }[]>()
  const duplicates = new Map<string, { hosts: string[]; files: Set<string> }>()

  const label = (file: string) =>
    displayPath(root, file, scope === 'user' ? '~/' : '')

  // A host folder that Atlas cannot resolve or read, such as a link to a
  // folder it may not search, holds no skills doctor can compare.
  function names(path: string): { name: string; file: string }[] {
    try {
      return readNames(path)
    } catch (error) {
      if (isUnresolvable(error)) return []

      throw error
    }
  }

  function readNames(path: string): { name: string; file: string }[] {
    if (!stat(path)) return []

    const physical = realpathSync(path)
    const cached = scanned.get(physical)

    if (cached) return cached

    const found = []

    if (stat(physical)?.isDirectory()) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(stagingPrefix))
          continue

        const file = join(path, entry.name, 'SKILL.md')
        const info = stat(file)

        if (!info) continue

        if (!info.isFile()) {
          diagnostics.push({
            ok: true,
            level: 'warn',
            file: label(file),
            message:
              'Malformed skill metadata. SKILL.md must be a regular file.',
          })

          continue
        }

        const bytes = readFileSync(file)

        try {
          found.push({
            name: declaredSkillName(bytes),
            file: join(physical, entry.name, 'SKILL.md'),
          })
        } catch (error) {
          diagnostics.push({
            ok: true,
            level: 'warn',
            file: label(file),
            message: `Malformed skill metadata. ${errorMessage(error)}`,
          })
        }
      }
    }

    scanned.set(physical, found)

    return found
  }

  const selections = Object.values(state.selections)

  const active =
    scope === 'project' && selections.length > 0
      ? new Set(selections.flatMap(({ hosts }) => hosts))
      : new Set(selected)

  for (const host of hosts as readonly RegisteredHost[]) {
    if (!active.has(host.id) || host.id === 'amp' || host.id === 'opencode')
      continue

    const paths = [
      ...[
        ...skillDirs(host, scope),
        ...(host.additionalSkillDirs?.[scope] ?? []),
      ].map((dir) => join(root.written, dir)),
      ...(host.id === 'codex' && scope === 'user'
        ? legacyCodexSkillDirs(root.written, home)
        : []),
      ...(host.id === 'copilot' && scope === 'user'
        ? [join(copilotHome(root.written, home), 'skills')]
        : []),
    ]

    const byName = new Map<string, Set<string>>()

    for (const path of new Set(paths)) {
      for (const { name, file } of names(path)) {
        const declared = Object.hasOwn(state.selections, name)
          ? state.selections[name]
          : undefined

        if (
          scope === 'project' &&
          declared &&
          !declared.hosts.includes(host.id)
        )
          continue

        const files = byName.get(name) ?? new Set<string>()
        files.add(file)
        byName.set(name, files)
      }
    }

    for (const [name, files] of byName) {
      if (files.size < 2) continue

      const copies = duplicates.get(name) ?? {
        hosts: [],
        files: new Set<string>(),
      }

      copies.hosts.push(host.name)
      for (const file of files) copies.files.add(file)
      duplicates.set(name, copies)
    }
  }

  for (const [name, copies] of duplicates) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined

    const recorded = new Set(
      pin?.paths?.map((path) => join(root.resolved, path.destination)),
    )

    const deliberate =
      pin !== undefined &&
      [...copies.files].every(
        (file) =>
          recorded.has(dirname(file)) &&
          checkObsolete(
            dirname(file),
            pin,
            scope === 'user' ? root : undefined,
          ),
      )

    const files = [...copies.files].map(label).sort()
    const message = `${copies.hosts.join(', ')} can read duplicate copies of skill "${name}" from ${files.join(', ')}.`

    diagnostics.push({
      ok: true,
      level: deliberate ? 'info' : 'warn',
      file: files[0]!,
      message,
    })
  }

  return diagnostics
}
