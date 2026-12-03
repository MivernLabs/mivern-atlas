import {
  accessSync,
  constants,
  realpathSync,
  readdirSync,
  readFileSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import {
  type PathValue,
  stat,
  isUnresolvable,
  isAccessDenied,
} from '../files/index.ts'
import { type Diagnostic } from '../output/index.ts'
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
  skillStateLabel,
} from './state/index.ts'
import { stagingPrefix } from './transactions/index.ts'
import { declaredSkillName } from './metadata.ts'
import { checkObsolete } from './ownership.ts'
import {
  type HostFolders,
  type RetirementCheck,
  isUnsearchableFolder,
} from './retirement/index.ts'
import { unreadableDuplicateDiagnostic } from './duplicate-unreadable.ts'
import { errorCode } from './link-walk.ts'

// folders names each host folder that the scan cannot list or search, once
// for all of doctor's scans.
export function duplicateSkillDiagnostics(options: {
  root: PathValue
  scope: SkillScope
  selected: SkillHost[]
  state: ReturnType<SkillState['read']>
  folders: HostFolders
  denied?: ReadonlySet<string>
  deniedIdentities?: ReadonlySet<string>
  stopped?: ReadonlySet<string>
  loadStop?: readonly string[]
  retirement?: RetirementCheck
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  home?: string | undefined
}): Diagnostic[] {
  const {
    root,
    scope,
    selected,
    state,
    folders,
    denied,
    deniedIdentities,
    stopped,
    loadStop,
    retirement,
    skillFiles,
    home,
  } = options

  const diagnostics: Diagnostic[] = []
  const scanned = new Map<string, { name: string; file: string }[]>()
  const duplicates = new Map<string, { hosts: string[]; files: Set<string> }>()

  const label = (file: string) => skillStateLabel(root, scope, file)

  // A host folder that Atlas cannot resolve, list or search, such as a link
  // to a folder it may not search, holds no skills doctor can compare.
  // Doctor names a folder that it may not list or search, including an
  // unsearchable subfolder inside a host skill folder. A path that leads
  // to something other than a folder holds no skills either, and doctor
  // skips it without a warning. An unreadable SKILL.md inside a searchable
  // subfolder fails only that entry's line with sync's message when sync
  // reads it, and warns and skips it when sync does not.
  function names(path: string): { name: string; file: string }[] {
    let physical
    let entries

    try {
      if (!stat(path)) return []

      physical = realpathSync(path)
      const cached = scanned.get(physical)

      if (cached) return cached
      if (!stat(physical)?.isDirectory()) return []

      entries = readdirSync(path, { withFileTypes: true })

      // Looking up an entry needs search access to the folder. Atlas asks
      // the folder itself, because an entry's own permissions can deny
      // reading its attributes.
      accessSync(physical, constants.X_OK)
    } catch (error) {
      if (errorCode(error) === 'ENAMETOOLONG') {
        folders.unresolvable(path, 'ENAMETOOLONG')

        return []
      }

      if (isAccessDenied(error)) folders.skip(path, 'duplicate skills')
      if (isUnresolvable(error)) return []

      throw error
    }

    const found = []

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(stagingPrefix)) continue

      const requestedCopy = join(path, entry.name)
      const folder = join(physical, entry.name)
      const file = join(requestedCopy, 'SKILL.md')
      const physicalFile = join(folder, 'SKILL.md')
      let info

      try {
        info = stat(physicalFile)
      } catch (error) {
        if (!isAccessDenied(error)) throw error

        if (isUnsearchableFolder(folder)) {
          folders.skip(requestedCopy, 'duplicate skills', folder)
        } else {
          const line = unreadableDuplicateDiagnostic({
            state,
            requestedCopy,
            folder,
            file,
            error,
            denied,
            deniedIdentities,
            stopped,
            loadStop,
            retirement,
            skillFiles,
            label,
          })

          if (line) diagnostics.push(line)
        }

        continue
      }

      if (!info) continue

      if (!info.isFile()) {
        diagnostics.push({
          ok: true,
          level: 'warn',
          file: label(file),
          message: 'Malformed skill metadata. SKILL.md must be a regular file.',
        })

        continue
      }

      let bytes

      try {
        bytes = readFileSync(physicalFile)
      } catch (error) {
        if (!isAccessDenied(error)) throw error

        const line = unreadableDuplicateDiagnostic({
          state,
          requestedCopy,
          folder,
          file,
          error,
          denied,
          deniedIdentities,
          stopped,
          loadStop,
          retirement,
          skillFiles,
          label,
        })

        if (line) diagnostics.push(line)

        continue
      }

      try {
        found.push({
          name: declaredSkillName(bytes, label(file)),
          file: physicalFile,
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
            { root },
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
