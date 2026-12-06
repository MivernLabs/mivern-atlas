import {
  serveStdio,
  StdioServerTransport,
} from '@modelcontextprotocol/server/stdio'
import { writeStderrLine } from '../terminal/index.ts'
import { toolLocations } from './locations.ts'
import { createAtlasServer } from './server.ts'

export async function serveAtlasStdio({
  cwd,
  home,
  signal,
}: {
  cwd: string
  home: string | undefined
  signal: AbortSignal
}): Promise<void> {
  if (signal.aborted) return

  const locations = toolLocations(cwd, home)
  const transport = new StdioServerTransport()

  const server = serveStdio(() => createAtlasServer(locations, signal), {
    transport,
    onerror: (error) => writeStderrLine(error.stack ?? error.message),
  })

  const { promise: closed, resolve: finish } = Promise.withResolvers<
    'closed' | 'interrupted' | 'hangup'
  >()

  const onClose = transport.onclose
  const interrupt = () => finish('interrupted')
  const hangup = () => finish('hangup')
  const handlesHangup = process.platform !== 'win32'

  // The SDK closes its instance on EOF. Observe the transport closing so
  // Atlas also releases the signal handlers that belong to this command.
  transport.onclose = () => {
    onClose?.()
    finish('closed')
  }

  signal.addEventListener('abort', interrupt, { once: true })

  if (handlesHangup) process.on('SIGHUP', hangup)

  const reason = await closed

  try {
    if (reason !== 'closed') await server.close()
    if (reason === 'hangup') process.exitCode = 129
  } finally {
    signal.removeEventListener('abort', interrupt)

    if (handlesHangup) process.off('SIGHUP', hangup)
  }
}
