import { packageManager } from '../package.json'

const [requiredBun] = packageManager.split('+')

if (`bun@${Bun.version}` !== requiredBun) {
  console.error(
    `Atlas builds require ${requiredBun}. Found bun@${Bun.version}. Run bunx --package ${requiredBun} bun run build to use the pinned version.`,
  )

  process.exitCode = 1
} else {
  const output =
    process.platform === 'win32' ? './dist/atlas.exe' : './dist/atlas'

  const result = Bun.spawnSync(
    [
      process.execPath,
      'build',
      '--compile',
      './src/main.ts',
      '--outfile',
      output,
    ],
    { stdout: 'inherit', stderr: 'inherit' },
  )

  if (result.signalCode)
    console.error(`Atlas compilation stopped with ${result.signalCode}.`)

  process.exitCode = result.exitCode ?? 1
}
