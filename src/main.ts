import { version } from '../package.json'
import { withGithubSession, withGithubSignal } from './github/index.ts'
import {
  completeFromShell,
  completionCallback,
} from './cli/completion/index.ts'
import { withInterrupt } from './cli/interrupt.ts'
import { withColorPreference, writeStdoutLine } from './terminal/index.ts'
import {
  isBareInvocation,
  readArguments,
  readColorPreference,
  reportFailure,
  runCommand,
  validateArguments,
  writeBanner,
  writeVersionBanner,
  type ParsedArguments,
} from './cli/index.ts'
import { createProject } from './project/index.ts'

async function main(args: ParsedArguments, signal: AbortSignal): Promise<void> {
  const started = performance.now()

  if (isBareInvocation()) writeBanner('stdout')

  const invocation = validateArguments(args)

  if (process.exitCode === 2) return

  if (args.values.version) {
    if (args.values.json) writeStdoutLine(JSON.stringify({ version }))
    else if (!writeVersionBanner()) writeStdoutLine(version)

    return
  }

  if (!invocation) return

  const project = createProject(
    process.cwd(),
    invocation.scope,
    invocation.values.home,
  )

  await withGithubSession(
    async () => runCommand(invocation, project, started, signal),
    {
      useLocalTools: true,
      projectRoot: project.scope === 'project' ? project.root : undefined,
    },
  )
}

if (Bun.argv[2] === completionCallback) {
  await completeFromShell(Bun.argv.slice(3))
} else {
  const args = readArguments()

  await withColorPreference(readColorPreference(args.tokens), () =>
    withInterrupt(
      (signal) => withGithubSignal(signal, () => main(args, signal)),
      (error) => {
        reportFailure(error)
        process.exitCode = 1
      },
    ),
  )
}
