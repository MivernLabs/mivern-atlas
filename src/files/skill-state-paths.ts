import { basename, dirname } from 'node:path'

export const skillJournalFolders = {
  install: 'skill-transactions',
  removal: 'skill-removals',
} as const

export const skillStateFiles = ['atlas.skills.json', 'atlas.skills.lock.json']
export const skillInstallsFile = 'skill-installs.json'

// Skill recovery reads these records when it decides whether an interrupted
// install or removal has finished.
export function isSkillRecoveryRecord(path: string): boolean {
  const name = basename(path)
  const folder = dirname(path)
  const parent = basename(folder)

  return (
    skillStateFiles.includes(name) ||
    (parent === '.atlas' && name === skillInstallsFile) ||
    (basename(dirname(folder)) === '.atlas' &&
      Object.values(skillJournalFolders).some(
        (journal) => journal === parent,
      ) &&
      name.endsWith('.json'))
  )
}
