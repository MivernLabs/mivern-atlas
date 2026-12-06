import { dirname, isAbsolute, join, resolve } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import { inside, stat, tryPhysicalPath } from '../files/index.ts'
import { record } from '../json/index.ts'
import {
  executable,
  executablePath,
  runExecutable,
  toolEnvironment,
} from '../process/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { HostCommandError, type DriverContext } from './driver.ts'
import { readJsonFile } from './json-file.ts'

export function hostEnvironment({
  root,
  home,
}: DriverContext): NodeJS.ProcessEnv {
  const env = toolEnvironment()
  env.PATH = executablePath(root, env.PATH ?? '')
  env.HOME = home

  if (process.platform === 'win32') env.USERPROFILE = home

  return env
}

type Command = { readonly file: string; readonly prefix?: readonly string[] }
type Invocation = {
  readonly unavailable: string | undefined
  run(args: readonly string[], signal: AbortSignal): Promise<void>
}

export function hostCommand(
  context: DriverContext,
  env: NodeJS.ProcessEnv,
  host: {
    readonly name: string
    readonly bin: string
    readonly npm?: string
    readonly failure?: (excerpt: string) => HostCommandError | undefined
  },
): Invocation {
  const { name, bin, npm, failure } = host
  const { scope, root } = context
  const path = env.PATH ?? ''
  const projectRoot = scope === 'project' ? root : undefined
  const find = (item: string) => executable(item, root, path, projectRoot)
  const windows = process.platform === 'win32'
  const native = find(windows ? bin + '.exe' : bin)

  const shim =
    windows && native === undefined
      ? (find(bin + '.cmd') ?? find(bin + '.bat'))
      : undefined

  let command: Command | undefined
  let unavailable: string | undefined

  if (native !== undefined) command = { file: native }
  else if (shim !== undefined && npm !== undefined) {
    const script = npmGlobalBin(shim, npm, bin, projectRoot)
    const node = find('node.exe')

    if (script && node) command = { file: node, prefix: [script] }
    else
      unavailable = `Cannot run the ${name} npm shim. Install Node.js and reinstall ${npm} globally with npm, then put Node.js and the npm global bin directory on PATH.`
  } else if (shim !== undefined) {
    unavailable = `Install the native ${name} executable and put it on PATH.`
  }

  if (command === undefined)
    unavailable ??= `${name} CLI is unavailable. Install ${bin} and put it on PATH.`

  return {
    unavailable,
    async run(args, signal) {
      if (command === undefined) throw new Error(unavailable)

      signal.throwIfAborted()

      const result = await runExecutable({
        command: command.file,
        cwd: root,
        args:
          command.prefix === undefined ? args : [...command.prefix, ...args],
        env,
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        maxBuffer: 64 * 1024,
        // Keep up to 300 UTF-8 characters when each uses four bytes.
        stderrTail: 1200,
      })

      if (result.kind === 'ok') return

      signal.throwIfAborted()

      const excerpt =
        result.kind === 'missing'
          ? ''
          : (result.stderr
              ?.toString('utf8')
              .trim()
              .split(/\r?\n/)
              .slice(-3)
              .join(' ')
              .slice(-300) ?? '')

      const detail = excerpt ? ' ' + excerpt : ''

      if (result.kind === 'timeout')
        throw new HostCommandError(`${name} CLI timed out.` + detail)

      throw (
        failure?.(excerpt) ??
        new HostCommandError(
          `${name} CLI failed.` +
            detail +
            ' Check the host configuration and rerun Atlas.',
        )
      )
    },
  }
}

function npmGlobalBin(
  shim: string,
  name: string,
  bin: string,
  projectRoot: string | undefined,
): string | undefined {
  // Windows npm global shims sit beside node_modules. Resolve the package
  // manifest instead of interpreting the batch file.
  const directory = join(dirname(shim), 'node_modules', name)

  try {
    const manifest = readJsonFile(join(directory, 'package.json'))

    if (!record(manifest) || manifest.name !== name) return undefined

    if (!record(manifest.bin) || !Object.hasOwn(manifest.bin, bin))
      return undefined

    const entry = manifest.bin[bin]

    if (
      typeof entry !== 'string' ||
      !entry ||
      entry.includes('\0') ||
      isAbsolute(entry)
    )
      return undefined

    const path = resolve(directory, entry)
    const script = tryPhysicalPath(path)
    const physicalDirectory = tryPhysicalPath(directory)

    const physicalRoot =
      projectRoot === undefined
        ? undefined
        : (tryPhysicalPath(projectRoot) ?? projectRoot)

    if (
      script === undefined ||
      physicalDirectory === undefined ||
      !inside(directory, path) ||
      !inside(physicalDirectory, script) ||
      (projectRoot !== undefined && inside(projectRoot, path)) ||
      (physicalRoot !== undefined && inside(physicalRoot, script)) ||
      !stat(script)?.isFile()
    )
      return undefined

    return script
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return undefined
  }
}

export function references(
  env: NonNullable<McpServerSelection['env']>,
): [string, string][] {
  return [...new Set(env)].map((key) => [key, '${' + key + '}'])
}
