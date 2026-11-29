import { join } from 'node:path'
import { signWithDeveloperId } from './codesign'
import { notarize } from './notarize'
import { binaryName, targetName, targets } from './targets'

const name = Bun.argv[2]
const target = targets.find((candidate) => targetName(candidate) === name)

if (target?.os !== 'darwin')
  throw new Error(`Expected a macOS release target. Got "${name}".`)

const binary = join('dist', 'release', binaryName(target))

signWithDeveloperId(binary, requiredEnv('MACOS_SIGNING_IDENTITY'))

notarize(binary, {
  path: requiredEnv('APP_STORE_CONNECT_API_KEY_PATH'),
  id: requiredEnv('APP_STORE_CONNECT_API_KEY_ID'),
  issuer: requiredEnv('APP_STORE_CONNECT_API_ISSUER_ID'),
})

function requiredEnv(variable: string): string {
  const value = process.env[variable]

  if (!value)
    throw new Error(
      `Set ${variable}. The release workflow reads it from the macos-signing environment.`,
    )

  return value
}
