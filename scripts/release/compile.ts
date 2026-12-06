import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'
import { packageManager } from '../../package.json'

export function compile(output: string, target?: string): void {
  const [requiredBun] = packageManager.split('+')

  if (`bun@${Bun.version}` !== requiredBun) {
    throw new Error(
      `Atlas builds require ${requiredBun}. Found bun@${Bun.version}. Run bunx --package ${requiredBun} bun run build to use the pinned version.`,
    )
  }

  mkdirSync(dirname(output), { recursive: true })

  const args = [
    process.execPath,
    'build',
    '--compile',
    '--bytecode',
    '--format=esm',
    './src/main.ts',
  ]

  if (target) args.push(`--target=bun-${target}`)

  const result = Bun.spawnSync([...args, '--outfile', output], {
    stdout: 'inherit',
    stderr: 'inherit',
  })

  if (!result.success)
    throw new Error(
      `Atlas compilation failed (${result.signalCode ?? result.exitCode}).`,
    )
}
