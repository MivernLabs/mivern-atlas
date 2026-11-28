import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// A write lock names the machine that took it by an identity that stays
// when the host name changes. macOS changes the host name with the network,
// such as Mac.lan and Mac.local, so a lock of this machine would look
// foreign. Each source below is readable without network or elevated
// rights. The lock stores a hash of the identity, not the identity itself.
//
// An identity that cannot be read is undefined, so no lock is provably of
// this machine and every lock blocks.
let cached: { value: string | undefined } | undefined

export function machineIdentity(): string | undefined {
  cached ??= { value: readIdentity() }

  return cached.value
}

function readIdentity(): string | undefined {
  const found = rawIdentity()

  return found === undefined
    ? undefined
    : createHash('sha256').update(`atlas-machine:${found}`).digest('hex')
}

function rawIdentity(): string | undefined {
  switch (process.platform) {
    case 'darwin':
      return (
        match(
          run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']),
          /"IOPlatformUUID"\s*=\s*"([^"]+)"/,
          'darwin',
        ) ??
        match(
          run('/usr/sbin/scutil', ['--get', 'LocalHostName']),
          /^(\S+)\s*$/,
          'darwin-local-host-name',
        )
      )
    case 'win32':
      return match(
        run(
          join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
          [
            'query',
            'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
            '/v',
            'MachineGuid',
          ],
        ),
        /MachineGuid\s+REG_SZ\s+(\S+)/,
        'win32',
      )

    default:
      for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        const found = match(readText(file), /^([0-9a-f]{32})\s*$/i, 'linux')

        if (found) return found
      }
  }
}

function match(
  text: string | undefined,
  pattern: RegExp,
  kind: string,
): string | undefined {
  const found = text === undefined ? undefined : pattern.exec(text)?.[1]

  return found ? `${kind}:${found}` : undefined
}

function run(command: string, args: string[]): string | undefined {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: 2_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })

    return result.status === 0 ? result.stdout : undefined
  } catch {
    return undefined
  }
}

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
}
