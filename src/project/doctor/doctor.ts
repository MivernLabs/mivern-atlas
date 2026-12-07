import { type Diagnostic, diagnostic, mark } from '../../output/index.ts'
import {
  targetHosts,
  projectBudgetHosts,
  projectHostWarnings,
  targets,
} from '../host-targets.ts'
import { type RegisteredHost, allHosts } from '../../hosts/index.ts'
import {
  type ProjectContext,
  label,
  initCommand,
  scopedStep,
} from '../context.ts'
import { validateState, hasDirectory } from '../write-lock.ts'
import {
  type ManifestLocation,
  manifestLocation,
  readManifest,
} from '../manifest-file.ts'
import { isProgrammingError } from '../../errors/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import { checkStateReadAccess, stat } from '../../files/index.ts'
import { type Manifest, type Selection } from '../../manifest/index.ts'
import { type SkillSyncPlan } from '../../skills/index.ts'
import { resolvePacks } from '../selection.ts'
import { renderGuidance, rulesLabel } from '../../guidance/index.ts'
import { toggleGroup } from '../toggles/index.ts'
import { findScopedSections } from '../scopes/index.ts'
import {
  hostBudgetMessage,
  hostBudgetSteps,
  readCodexBudgetSettings,
  type CodexBudgetSettings,
  type HostBudgetReport,
} from '../budgets/index.ts'
import { checkPackOverlap, checkRemovedScopes, checkScopes } from './scopes.ts'
import { checkSkills } from './skills.ts'
import { guidanceTargetCheck, checkProjectFiles } from './guidance.ts'
import { checkUserHosts } from './hosts.ts'
import { checkDisabledSections } from './disabled.ts'
import { checkSources } from './sources.ts'
import { checkLockAccess, checkPins, readDoctorLock } from './pins.ts'
import {
  applyGuidanceResult,
  checkDoctorLocks,
  checkRules,
  checkStateIgnore,
  doctorMessage,
  planGuidanceDestinations,
} from './sync-gate.ts'
import { checkMcp } from './mcp.ts'
import { type SyncStage, SyncStops } from './sync-stops.ts'
import { checkProposals } from './proposals.ts'

type GuidanceCheck = {
  targetCheck: ReturnType<typeof guidanceTargetCheck>
  codexSettings: () => CodexBudgetSettings
  diagnostics: Diagnostic[]
  selected: RegisteredHost['id'][]
  plan: SkillSyncPlan
  budgets?: readonly HostBudgetReport[]
  projectSection?: string
  manifest?: Manifest
}

// SyncStops keeps the first blocking stop in sync's order. Budget checks
// report warnings and failures independently of that stop.
export async function doctorProject(
  context: ProjectContext,
  platform: NodeJS.Platform = process.platform,
  { groupMcpDefaults = false }: { groupMcpDefaults?: boolean } = {},
): Promise<Diagnostic[]> {
  checkGithubInterrupt()

  const stops = new SyncStops()
  const guidance = await checkGuidance(context, platform, stops)

  const skills = await checkSkills(
    context,
    guidance.selected,
    guidance.plan,
    stops,
  )

  checkGithubInterrupt()

  const mcp = guidance.manifest
    ? checkMcp(context, guidance.manifest, groupMcpDefaults)
    : []

  return [
    ...stops.settle(guidance.diagnostics, skills),
    ...(guidance.budgets ?? []).map((budget) => {
      const statusLevel = budget.status === 'measured' ? 'ok' : 'warn'
      const level = budget.over ? budget.overageLevel : statusLevel

      const line = diagnostic(
        level,
        budget.path,
        hostBudgetMessage(budget, 'doctor'),
      )

      const next = hostBudgetSteps(context, budget)

      if (budget.over && level === 'warn')
        next.push([
          'To make doctor fail on this overage, add a hosts list to ',
          mark('path', 'atlas.json'),
          ` with every host you use, including ${budget.host}. Doctor then checks budgets only for those hosts.`,
        ])

      return next.length
        ? { ...line, recovery: { why: undefined, next } }
        : line
    }),
    ...mcp,
    ...checkProposals(context),
  ]
}

async function checkGuidance(
  context: ProjectContext,
  platform: NodeJS.Platform,
  stops: SyncStops,
): Promise<GuidanceCheck> {
  let settings: CodexBudgetSettings | undefined

  const codexSettings = (): CodexBudgetSettings =>
    (settings ??= readCodexBudgetSettings(context))

  const check: GuidanceCheck = {
    codexSettings,
    targetCheck: guidanceTargetCheck(context, stops, () => {
      if (context.scope !== 'project') return undefined

      const manifest = check.manifest

      if (
        manifest &&
        !projectBudgetHosts(manifest).some(({ id }) => id === 'codex')
      )
        return undefined

      return codexSettings()
    }),
    diagnostics: [],
    selected: context.scope === 'project' ? allHosts : [],
    plan: { kind: 'stopped' },
  }

  // The step doctor is checking, and the file a failure there names.
  const at: { stage: SyncStage; file: string } = {
    stage: 'setup',
    file: label(context, context.directory),
  }

  try {
    await checkGuidanceSteps(context, platform, stops, check, at)
  } catch (error) {
    checkGithubInterrupt()

    if (isProgrammingError(error)) throw error

    const message = doctorMessage(error)
    stops.stop(at.stage, at.file, message)
    check.diagnostics.push(diagnostic('fail', at.file, message))
  }

  if (context.scope === 'project') {
    const section = check.projectSection
    const [target] = targets(context, [], section ?? '')

    check.diagnostics.push(
      ...check.targetCheck(target!, section !== undefined),
      ...checkProjectFiles(context, stops),
    )
  }

  const planFile = applyGuidanceResult(check.diagnostics, check.plan)
  stops.planned(check.plan, planFile)

  // Skill doctor names the line that shows the plan's stop.
  if (check.plan.kind === 'stopped' && planFile !== undefined)
    check.plan = { ...check.plan, file: planFile }

  return check
}

async function checkGuidanceSteps(
  context: ProjectContext,
  platform: NodeJS.Platform,
  stops: SyncStops,
  check: GuidanceCheck,
  at: { stage: SyncStage; file: string },
): Promise<void> {
  const { diagnostics } = check

  if (context.scope === 'user')
    check.selected = targetHosts(context, { schema: 1, packs: {} }).map(
      ({ id }) => id,
    )

  validateState(context)

  let project: { location: ManifestLocation; manifest: Manifest } | undefined
  let lockReadable = true

  // Project sync checks read access to atlas.json and atlas.lock.json and
  // reads atlas.json before it reads the rules.
  if (context.scope === 'project') {
    if (!hasDirectory(context))
      throw new Error(`Missing .atlas directory. Run ${initCommand(context)}.`)

    at.stage = 'access'
    at.file = label(context, context.manifest)
    const location = manifestLocation(context)
    at.file = location.label
    checkStateReadAccess(location.path)

    const lockAccess = checkLockAccess(context, stops)
    diagnostics.push(...lockAccess)
    lockReadable = lockAccess.length === 0

    at.stage = 'rules'
    project = { location, manifest: readManifest(context, location) }
  }

  const rules =
    project || stat(context.manifest)
      ? checkRules(context, Object.keys(project?.manifest.scopes ?? {}), stops)
      : undefined

  diagnostics.push(...(rules?.diagnostics ?? []))

  at.stage = 'write-lock'
  const locks = checkDoctorLocks(context)
  diagnostics.push(...locks.diagnostics)

  if (locks.blockedLock) stops.stop('write-lock', locks.blockedLock)

  if (context.scope === 'user' && !stat(context.manifest)) {
    diagnostics.push(
      diagnostic(
        'warn',
        label(context, context.manifest),
        'No personal guidance profile.',
        ['Run ', ...scopedStep(context, 'atlas init'), '.'],
      ),
      ...projectHostWarnings(
        context,
        targetHosts(context, { schema: 1, packs: {} }),
      ).map((message) => diagnostic('warn', 'hosts', message)),
    )

    const ignore = checkStateIgnore(context, stops)
    diagnostics.push(...ignore)

    check.plan = ignore[0]
      ? { kind: 'stopped', file: ignore[0].file }
      : { kind: 'unprofiled' }

    return
  }

  // Sync reads personal atlas.json after the skill files.
  at.stage = 'profile'
  const location = project?.location ?? manifestLocation(context)
  at.file = location.label
  const manifest = project?.manifest ?? readManifest(context, location)
  check.manifest = manifest

  at.stage = 'guidance-inputs'
  const lock = readDoctorLock(context, lockReadable, stops)
  diagnostics.push(...lock.diagnostics)

  const hosts = targetHosts(context, manifest)

  if (context.scope === 'user') check.selected = hosts.map(({ id }) => id)

  const folders = Object.keys(manifest.scopes ?? {})

  diagnostics.push(
    ...checkPackOverlap(manifest),
    ...checkSources(context, manifest, location, platform),
  )

  // Sync resolves the root packs before the scoped packs.
  let packs: Record<string, Selection> | undefined

  try {
    packs = await resolvePacks(context, manifest, {
      lock: lock.value,
      offline: true,
    })
  } catch (error) {
    if (isProgrammingError(error)) throw error

    const message = doctorMessage(error)
    stops.stop('guidance-inputs', location.label, message)
    diagnostics.push(diagnostic('fail', location.label, message))
  }

  checkGithubInterrupt()

  const { scoped, groups, ...scopes } = await checkScopes(context, manifest, {
    lock: lock.value,
    failedRules: rules?.failedScopes ?? new Set(),
    targetCheck: check.targetCheck,
    stops,
  })

  diagnostics.push(...scopes.diagnostics)

  if (context.scope === 'project')
    diagnostics.push(
      ...checkRemovedScopes(findScopedSections(context), folders, platform),
    )

  if (packs === undefined) return

  const root = toggleGroup(packs, manifest.disabled)

  diagnostics.push(
    ...checkDisabledSections(
      context,
      location.label,
      [root, ...groups],
      platform,
    ),
  )

  const resolved = { packs, scopes: scoped }
  const allScopes = Object.keys(scoped).length === folders.length

  if (allScopes)
    diagnostics.push(...checkPins(context, location.label, lock, resolved))

  // Rendering reads the root rules again, and checkRules reported them.
  if (rules?.rootFailed) return

  at.stage = 'guidance-plan'
  at.file = rulesLabel(context.scope)

  const section = renderGuidance(context.root, packs, context.scope, {
    folders,
    toggles: root.toggles,
  })

  if (context.scope === 'project') {
    check.projectSection = section
  } else {
    diagnostics.push(
      ...targets(context, hosts, section).flatMap((target) =>
        check.targetCheck(target, true),
      ),
      ...checkUserHosts(context, hosts),
    )
  }

  // Sync plans guidance only after it takes the write locks.
  if (!stops.stopsAt('write-lock') && !lock.invalid && allScopes) {
    const { budgets, ...plan } = planGuidanceDestinations(
      context,
      location,
      manifest,
      resolved,
      check.codexSettings,
    )

    check.plan = plan

    if (budgets) check.budgets = budgets
  }
}
