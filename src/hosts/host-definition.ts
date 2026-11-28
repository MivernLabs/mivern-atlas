export type Host = {
  id: string
  name: string
  docs: readonly string[]
  checked: string
  detection: { binaries?: readonly string[]; paths?: readonly string[] }
  projectSkillDirs: readonly string[]
  userInstruction?: string
  userSkillDirs: readonly string[]
  additionalSkillDirs?: {
    project?: readonly string[]
    user?: readonly string[]
  }
  notes: string
}
