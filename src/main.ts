import { withGithubSignal } from './github/index.ts'
import { withInterrupt } from './cli/interrupt.ts'
import { AtlasError } from './errors/index.ts'
import { writeAtlasError } from './cli/error-output.ts'
import { version } from '../package.json'
import { writeStdoutLine } from './terminal/index.ts'
import {
  isBareInvocation,
  readArguments,
  runCommand,
  validateArguments,
  writeBanner,
  writeErrorLine,
  writeVersionBanner,
} from './cli/index.ts'
import { createProject } from './project/index.ts'

async function main(): Promise<void> {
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

  await runCommand(invocation, project, started)
}

await withInterrupt(
  (signal) => withGithubSignal(signal, main),
  (error) => {
    if (error instanceof AtlasError) writeAtlasError(error)
    else
      writeErrorLine(
        `atlas ${version}: ${error instanceof Error ? error.message : String(error)}`,
      )

    process.exitCode = 1
  },
)
