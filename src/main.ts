import { version } from '../package.json'
import { readArguments, runCommand, validateArguments } from './cli/index.ts'
import { createProject } from './project/index.ts'
import { PartialFailure } from './errors/index.ts'

async function main(): Promise<void> {
  const args = readArguments()

  if (!args) return

  if (args.values.version) {
    console.log(version)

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
  if (error instanceof PartialFailure && error.output !== '')
    console.log(error.output)

  console.error(
    `atlas ${version}: ${error instanceof Error ? error.message : String(error)}`,
  )

  process.exitCode = 1
}
