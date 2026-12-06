import { canWriteTerminal } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { complete, completionCallback, completionScript } from './tab.ts'
import { isShell } from './shells.ts'

export { completionCallback }

export async function completeFromShell(args: string[]): Promise<void> {
  const newWord = args[0] === '--new-word'
  const separator = newWord ? 1 : 0

  if (args[separator] !== '--') return

  const words = args.slice(separator + 1)

  if (newWord) words.push('')

  try {
    await complete(words)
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

  if (canWriteTerminal(process.stdout))
    process.stdout.write(completionScript(shell))
}
