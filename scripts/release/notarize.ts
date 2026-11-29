import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

export type NotaryKey = {
  readonly path: string
  readonly id: string
  readonly issuer: string
}

type Submission = { id?: unknown; status?: unknown; message?: unknown }

// Apple cannot staple a ticket to a bare Mach-O file. Gatekeeper fetches the
// ticket online the first time a quarantined copy runs, so the binary bytes
// stay the same and the checksums need no update.
export function notarize(binary: string, key: NotaryKey): void {
  const name = basename(binary)
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-notarize-'))

  const credentials = [
    '--key',
    key.path,
    '--key-id',
    key.id,
    '--issuer',
    key.issuer,
  ]

  try {
    const archive = join(temporary, `${name}.zip`)
    run(['ditto', '-c', '-k', '--keepParent', binary, archive])

    const result = Bun.spawnSync(
      [
        'xcrun',
        'notarytool',
        'submit',
        archive,
        ...credentials,
        '--wait',
        '--timeout',
        '30m',
        '--output-format',
        'json',
      ],
      { stderr: 'inherit' },
    )

    const output = result.stdout.toString()
    const submission = parseSubmission(output)

    if (submission === undefined)
      throw new Error(
        `notarytool did not report a result for ${name} (exit ${result.exitCode}). Its output was:\n${output}`,
      )

    if (submission.status === 'Accepted') {
      console.log(`Apple notarized ${name} in submission ${submission.id}.`)

      return
    }

    if (typeof submission.id === 'string')
      Bun.spawnSync(
        ['xcrun', 'notarytool', 'log', submission.id, ...credentials],
        {
          stdout: 'inherit',
          stderr: 'inherit',
        },
      )

    throw new Error(
      `Apple did not notarize ${name}. Status ${String(submission.status ?? 'unknown')}. ${String(submission.message ?? '')}`.trim(),
    )
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

// notarytool prints one JSON object. Anything else, such as null, counts as no result.
export function parseSubmission(output: string): Submission | undefined {
  let parsed: unknown

  try {
    parsed = JSON.parse(output)
  } catch {
    return undefined
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    return undefined

  return parsed
}

function run(args: string[]): void {
  const result = Bun.spawnSync(args, { stdout: 'inherit', stderr: 'inherit' })

  if (!result.success)
    throw new Error(
      `${args[0]} failed (${result.signalCode ?? result.exitCode}).`,
    )
}
