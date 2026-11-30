import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { complete, completionCallback, completionScript } from './tab.ts'
import { isShell } from './shells.ts'

export { completionCallback }

export function completeFromShell(args: string[]): void {
  if (args[0] !== '--') return

  try {
    complete(args.slice(1))
  } catch {
    // The shell treats a failed lookup as an empty set of candidates.
  }
}

export function runCompletion({ command, positionals }: Invocation): void {
  const shell = positionals[1]!

  if (!isShell(shell)) {
    usageError(`Unknown shell "${shell}".`, command)

    return
  }

  process.stdout.write(completionScript(shell))
}
