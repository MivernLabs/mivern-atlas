import { guidanceLimits } from './guidance-limits.ts'

// Keep the complete host registry together so the host IDs derive from one table.
const checked = '2026-12-06'
export const codexGuidanceNames = ['AGENTS.override.md', 'AGENTS.md'] as const

type ParentGuidance = {
  readonly boundary: 'marker' | 'filesystem' | 'home' | 'home-or-marker'
  readonly files: readonly string[]
  readonly selection?: 'first'
  readonly order?: 'nearest-first'
}

type Host = {
  id: string
  name: string
  docs: readonly string[]
  checked: string
  detection: { binaries?: readonly string[]; paths?: readonly string[] }
  projectSkillDirs: readonly string[]
  projectGuidance?: {
    nestedAgents?: true
    rootPrecedence?: readonly string[]
    extraRoot?: readonly string[]
  }
  parentGuidance?: ParentGuidance
  userGuidance?: { fallback?: string; extra?: readonly string[] }
  userInstruction?: string
  userSkillDirs: readonly string[]
  additionalSkillDirs?: {
    project?: readonly string[]
    user?: readonly string[]
  }
  notes: string
}

export const hosts = [
  {
    id: 'codex',
    name: 'Codex',
    checked,
    docs: [
      'https://learn.chatgpt.com/docs/agent-configuration/agents-md',
      'https://learn.chatgpt.com/docs/build-skills',
    ],
    detection: { binaries: ['codex'], paths: ['.codex'] },
    projectSkillDirs: ['.agents/skills'],
    parentGuidance: {
      boundary: 'marker',
      files: codexGuidanceNames,
      selection: 'first',
    },
    userInstruction: '.codex/AGENTS.md',
    userSkillDirs: ['.agents/skills'],
    notes: `CODEX_HOME can override the instruction path. Legacy user skills can appear alongside shared skills. Project instructions share a ${guidanceLimits.codex.toLocaleString('en-US')}-byte default budget along the current path.`,
  },
  {
    id: 'claude',
    name: 'Claude Code',
    checked,
    docs: [
      'https://code.claude.com/docs/en/memory',
      'https://code.claude.com/docs/en/skills',
    ],
    detection: { binaries: ['claude'], paths: ['.claude'] },
    projectSkillDirs: ['.claude/skills'],
    parentGuidance: {
      boundary: 'filesystem',
      files: ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'],
    },
    userInstruction: '.claude/CLAUDE.md',
    userSkillDirs: ['.claude/skills'],
    notes:
      'An existing project CLAUDE.md must import root AGENTS.md for default Claude discovery.',
  },
  {
    id: 'opencode',
    parentGuidance: {
      boundary: 'home-or-marker',
      files: ['AGENTS.md', 'CLAUDE.md'],
      selection: 'first',
      order: 'nearest-first',
    },
    userGuidance: { fallback: '.claude/CLAUDE.md' },
    name: 'OpenCode',
    checked: '2026-12-07',
    docs: [
      'https://opencode.ai/docs/mcp-servers/',
      'https://opencode.ai/v1/docs/mcp-servers/',
      'https://opencode.ai/docs/instructions/',
      'https://opencode.ai/docs/skills',
    ],
    detection: { binaries: ['opencode'], paths: ['.config/opencode'] },
    projectSkillDirs: ['.agents/skills', '.claude/skills'],
    userInstruction: '.config/opencode/AGENTS.md',
    userSkillDirs: ['.agents/skills', '.claude/skills'],
    additionalSkillDirs: {
      project: ['.opencode/skills'],
      user: ['.config/opencode/skills'],
    },
    notes: 'The later source wins when the same skill is present twice.',
  },
  {
    id: 'antigravity',
    parentGuidance: {
      boundary: 'marker',
      files: ['', '.agents/', '.agent/', '_agents/', '_agent/'].flatMap(
        (directory) => [directory + 'AGENTS.md', directory + 'GEMINI.md'],
      ),
    },
    projectGuidance: { extraRoot: ['GEMINI.md'] },
    userGuidance: { extra: ['.gemini/GEMINI.md'] },
    name: 'Antigravity',
    checked: '2026-12-07',
    docs: [
      'https://antigravity.google/docs/rules',
      'https://antigravity.google/docs/skills',
      'https://antigravity.google/docs/mcp',
    ],
    detection: {
      binaries: ['agy'],
      paths: [
        '.gemini/config',
        '.gemini/antigravity',
        '.gemini/antigravity-cli',
      ],
    },
    projectSkillDirs: ['.agents/skills'],
    userInstruction: '.gemini/AGENTS.md',
    userSkillDirs: ['.gemini/config/skills'],
    additionalSkillDirs: {
      user: [
        '.gemini/skills',
        '.gemini/antigravity/skills',
        '.gemini/antigravity-cli/skills',
      ],
    },
    notes: `Truncates instruction files over ${guidanceLimits.antigravity.toLocaleString('en-US')} bytes and combines AGENTS.md with GEMINI.md.`,
  },
  {
    id: 'gemini',
    parentGuidance: { boundary: 'marker', files: ['GEMINI.md'] },
    name: 'Gemini CLI',
    checked,
    docs: [
      'https://geminicli.com/docs/cli/gemini-md',
      'https://geminicli.com/docs/reference/memport',
      'https://geminicli.com/docs/cli/skills',
    ],
    detection: { binaries: ['gemini'] },
    projectSkillDirs: ['.agents/skills'],
    userInstruction: '.gemini/GEMINI.md',
    userSkillDirs: ['.agents/skills'],
    additionalSkillDirs: {
      project: ['.gemini/skills'],
      user: ['.gemini/skills'],
    },
    notes:
      'Configure context.fileName to read project AGENTS.md. Global GEMINI.md imports the shared .gemini/AGENTS.md.',
  },
  {
    id: 'cursor',
    projectGuidance: { nestedAgents: true },
    name: 'Cursor',
    checked: '2026-12-07',
    docs: [
      'https://cursor.com/docs/context/rules',
      'https://cursor.com/docs/context/skills',
      'https://cursor.com/docs/cli/using',
      'https://cursor.com/docs/context/mcp',
    ],
    detection: { binaries: ['agent', 'cursor'], paths: ['.cursor'] },
    projectSkillDirs: ['.agents/skills', '.claude/skills'],
    userSkillDirs: ['.agents/skills', '.claude/skills'],
    additionalSkillDirs: {
      project: ['.cursor/skills', '.codex/skills'],
      user: ['.cursor/skills', '.codex/skills'],
    },
    notes:
      'User rules live in Settings. Duplicate skill handling is undocumented.',
  },
  {
    id: 'copilot',
    parentGuidance: {
      boundary: 'marker',
      files: [
        '.github/copilot-instructions.md',
        'AGENTS.md',
        'CLAUDE.md',
        '.claude/CLAUDE.md',
        'GEMINI.md',
      ],
    },
    projectGuidance: { nestedAgents: true },
    name: 'Copilot',
    checked,
    docs: [
      'https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions',
      'https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills',
    ],
    detection: { binaries: ['copilot'], paths: ['.copilot'] },
    projectSkillDirs: ['.agents/skills', '.claude/skills'],
    userInstruction: '.copilot/copilot-instructions.md',
    userSkillDirs: ['.agents/skills'],
    additionalSkillDirs: {
      project: ['.github/skills'],
      user: ['.copilot/skills'],
    },
    notes:
      'Skill paths are documented for Copilot CLI. Duplicate skill handling is undocumented.',
  },
  {
    id: 'zed',
    projectGuidance: {
      rootPrecedence: [
        '.rules',
        '.cursorrules',
        '.clinerules',
        '.github/copilot-instructions.md',
        'AGENTS.md',
      ],
    },
    name: 'Zed',
    checked: '2026-12-07',
    docs: [
      'https://zed.dev/docs/ai/instructions',
      'https://zed.dev/docs/ai/skills',
      'https://zed.dev/docs/ai/mcp',
    ],
    detection: { binaries: ['zed'], paths: ['.config/zed'] },
    projectSkillDirs: ['.agents/skills'],
    userInstruction: '.config/zed/AGENTS.md',
    userSkillDirs: ['.agents/skills'],
    notes:
      'Reads only the first matching project instruction file. Legacy rules files can hide AGENTS.md.',
  },
  {
    id: 'junie',
    name: 'Junie',
    checked: '2026-12-07',
    docs: [
      'https://junie.jetbrains.com/docs/guidelines-and-memory.html',
      'https://junie.jetbrains.com/docs/agent-skills.html',
      'https://junie.jetbrains.com/docs/junie-cli-subagents.html',
      'https://junie.jetbrains.com/docs/junie-cli-mcp-configuration.html',
    ],
    detection: { binaries: ['junie'], paths: ['.junie'] },
    projectSkillDirs: ['.agents/skills'],
    userInstruction: '.junie/AGENTS.md',
    userSkillDirs: ['.agents/skills'],
    additionalSkillDirs: {
      project: ['.junie/skills'],
      user: ['.junie/skills'],
    },
    notes:
      'Treats Markdown under .agents/ outside skills/ as subagent definitions.',
  },
  {
    id: 'devin',
    name: 'Devin Desktop',
    checked: '2026-12-07',
    docs: [
      'https://docs.devin.ai/desktop/cascade/memories',
      'https://docs.devin.ai/desktop/cascade/skills',
      'https://docs.devin.ai/desktop/cascade/mcp',
      'https://docs.devin.ai/cli/extensibility/mcp/configuration',
    ],
    detection: {
      binaries: ['devin', 'devin-desktop', 'windsurf'],
      paths: ['.devin', '.codeium/windsurf'],
    },
    projectSkillDirs: ['.agents/skills'],
    userInstruction: '.devin/global_rules.md',
    userSkillDirs: ['.agents/skills'],
    additionalSkillDirs: {
      project: ['.devin/skills', '.windsurf/skills'],
      user: ['.config/devin/skills', '.codeium/windsurf/skills'],
    },
    notes: 'Uses shared skills alongside legacy Windsurf paths.',
  },
  {
    id: 'amp',
    parentGuidance: {
      boundary: 'home',
      files: ['AGENTS.md', 'AGENT.md', 'CLAUDE.md'],
      selection: 'first',
    },
    projectGuidance: { nestedAgents: true },
    name: 'Amp',
    checked: '2026-12-07',
    docs: [
      'https://ampcode.com/docs/customize/mcp',
      'https://ampcode.com/docs/customize/agents-md',
      'https://ampcode.com/docs/customize/skills',
    ],
    detection: { binaries: ['amp'], paths: ['.config/amp'] },
    projectSkillDirs: ['.agents/skills', '.claude/skills'],
    userInstruction: '.config/amp/AGENTS.md',
    userSkillDirs: ['.agents/skills', '.claude/skills'],
    additionalSkillDirs: {
      user: ['.config/agents/skills', '.config/amp/skills'],
    },
    notes: 'The first copy of a named skill wins.',
  },
  {
    id: 'kiro',
    name: 'Kiro',
    checked: '2026-12-07',
    docs: [
      'https://kiro.dev/docs/steering',
      'https://kiro.dev/docs/skills',
      'https://kiro.dev/docs/mcp/configuration',
    ],
    detection: { paths: ['.kiro'] },
    projectSkillDirs: ['.kiro/skills'],
    userInstruction: '.kiro/steering/AGENTS.md',
    userSkillDirs: ['.kiro/skills'],
    notes:
      'Uses its own skill directory. Workspace skills take precedence over user skills.',
  },
  {
    id: 'goose',
    parentGuidance: { boundary: 'marker', files: ['.goosehints', 'AGENTS.md'] },
    projectGuidance: { nestedAgents: true },
    name: 'Goose',
    checked: '2026-12-07',
    docs: [
      'https://goose-docs.ai/docs/guides/context-engineering/using-goosehints',
      'https://goose-docs.ai/docs/guides/context-engineering/using-skills',
      'https://goose-docs.ai/docs/getting-started/using-extensions',
      'https://goose-docs.ai/docs/guides/config-files',
    ],
    detection: { binaries: ['goose'], paths: ['.config/goose'] },
    projectSkillDirs: ['.agents/skills', '.claude/skills'],
    userInstruction: '.config/goose/.goosehints',
    userSkillDirs: ['.agents/skills'],
    additionalSkillDirs: {
      project: ['.goose/skills'],
      user: ['.claude/skills'],
    },
    notes: 'Duplicate skill handling is undocumented.',
  },
  {
    id: 'factory',
    parentGuidance: {
      boundary: 'marker',
      files: ['', '.factory/', '.agents/', '.agent/'].flatMap((directory) =>
        ['AGENTS.md', 'agents.md', 'Agents.md', 'CLAUDE.md', 'Claude.md'].map(
          (file) => directory + file,
        ),
      ),
    },
    projectGuidance: { nestedAgents: true },
    name: 'Factory Droid',
    checked: '2026-12-07',
    docs: [
      'https://docs.factory.com/harness/mcp',
      'https://docs.factory.com/harness/agents-md',
      'https://docs.factory.com/cli/configuration/skills',
    ],
    detection: { binaries: ['droid'], paths: ['.factory'] },
    projectSkillDirs: ['.agents/skills'],
    userInstruction: '.factory/AGENTS.md',
    userSkillDirs: ['.agents/skills'],
    additionalSkillDirs: {
      project: ['.factory/skills'],
      user: ['.factory/skills'],
    },
    notes:
      "The user instruction filename is inferred from Factory's documented directories.",
  },
  {
    id: 'cline',
    name: 'Cline',
    checked: '2026-12-07',
    docs: [
      'https://docs.cline.bot/mcp/mcp-overview',
      'https://docs.cline.bot/cli/cli-reference#configuration-files',
      'https://docs.cline.bot/customization/cline-rules',
      'https://docs.cline.bot/customization/skills',
    ],
    detection: { binaries: ['cline'], paths: ['.cline'] },
    projectSkillDirs: ['.claude/skills'],
    userInstruction: '.cline/rules/atlas.md',
    userSkillDirs: ['.cline/skills'],
    additionalSkillDirs: { project: ['.cline/skills', '.clinerules/skills'] },
    notes:
      'Atlas owns the entire user atlas.md. Cline reads .claude/skills in projects.',
  },
  {
    id: 'muse',
    parentGuidance: {
      boundary: 'marker',
      files: [
        'AGENTS.md',
        'CLAUDE.md',
        '.agents/AGENTS.md',
        '.claude/CLAUDE.md',
      ],
      selection: 'first',
    },
    name: 'Muse Code',
    checked: '2026-12-07',
    docs: [
      'https://meta-models.github.io/muse-code-sdk/next/guides/extend/mcp-servers/',
      'https://dev.meta.ai/docs/muse-code/configuration.md',
      'https://dev.meta.ai/docs/muse-code/extending.md',
    ],
    detection: { binaries: ['muse'], paths: ['.config/muse'] },
    projectSkillDirs: ['.agents/skills', '.claude/skills'],
    userSkillDirs: ['.agents/skills', '.claude/skills'],
    additionalSkillDirs: {
      project: ['.codex/skills'],
      user: ['.config/muse/skills', '.codex/skills'],
    },
    notes:
      'The global instruction path and duplicate skill handling are undocumented.',
  },
] as const satisfies readonly Host[]

export type HostId = (typeof hosts)[number]['id']
export type RegisteredHost = Host & { id: HostId }
