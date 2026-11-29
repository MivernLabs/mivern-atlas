import { version } from '../package.json'
import { writeStdoutLine } from './terminal/index.ts'
import { writeErrorLine } from './cli/status.ts'
import { readArguments, runCommand, validateArguments } from './cli/index.ts'
import { createProject } from './project/index.ts'

async function main(): Promise<void> {
  const args = readArguments()

  if (!args) return

  if (args.values.version) {
    writeStdoutLine(version)

    return
  }

  const invocation = validateArguments(args)

  if (!invocation) return

  const project = createProject(
    process.cwd(),
    invocation.scope,
    invocation.values.home,
  )

  await runCommand(invocation, project)
}

try {
  await main()
} catch (error) {
  writeErrorLine(
    `atlas ${version}: ${error instanceof Error ? error.message : String(error)}`,
  )

  process.exitCode = 1
}
