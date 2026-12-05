import { version } from '../package.json'
import { withGithubSession, withGithubSignal } from './github/index.ts'
import {
  completeFromShell,
  completionCallback,
} from './cli/completion/index.ts'
import { withInterrupt } from './cli/interrupt.ts'
import { writeStdoutLine } from './terminal/index.ts'
import {
  isBareInvocation,
  readArguments,
  reportFailure,
  runCommand,
  validateArguments,
  writeBanner,
  writeVersionBanner,
} from './cli/index.ts'
import { createProject } from './project/index.ts'

async function main(signal: AbortSignal): Promise<void> {
  const started = performance.now()
  const args = readArguments()

  if (isBareInvocation()) writeBanner('stdout')

  const invocation = validateArguments(args)

  if (process.exitCode === 2) return

  if (args.values.version) {
    if (args.values.json || !writeVersionBanner()) writeStdoutLine(version)

    return
  }

  if (!invocation) return

  const project = createProject(
    process.cwd(),
    invocation.scope,
    invocation.values.home,
  )

  await runCommand(invocation, project, started, signal)
}

if (Bun.argv[2] === completionCallback) {
  await withGithubSession(() => completeFromShell(Bun.argv.slice(3)))
} else
  await withInterrupt(
    (signal) =>
      withGithubSignal(signal, () => withGithubSession(() => main(signal))),
    (error) => {
      reportFailure(error)
      process.exitCode = 1
    },
  )
