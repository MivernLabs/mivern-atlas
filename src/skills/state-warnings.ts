import { type Diagnostic, scopedCommand } from '../output/index.ts'
import { type State, type migrateSkillState } from './state/index.ts'

// Warnings about the skill state that sync passes over.
export function stateWarnings(options: {
  state: ReturnType<typeof migrateSkillState>
  raw: State
  flags: string | undefined
  lockLabel: string
}): Diagnostic[] {
  const { state, raw, flags, lockLabel } = options
  const diagnostics: Diagnostic[] = []

  if (raw.foreignRoutes)
    diagnostics.push({
      ok: true,
      level: 'warn',
      file: '~/.atlas/atlas.skills.lock.json',
      message: 'Skipped legacy skill paths outside this home.',
    })

  // A removal interrupted between its two state writes leaves a lock entry
  // without a selection. Sync ignores it, and skill remove clears it.
  for (const name of Object.keys(state.pins)) {
    if (Object.hasOwn(state.selections, name)) continue

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: lockLabel,
      message: `Skill "${name}" has a lock entry but no selection. Run ${scopedCommand(`atlas skill remove ${name}`, flags)} to clear it.`,
    })
  }

  return diagnostics
}
