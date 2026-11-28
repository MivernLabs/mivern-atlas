import { expect } from 'bun:test'

type Exited = {
  exitCode: number | null
  signalCode?: string | number | null
}

// Checks that a child process ended by process.kill(pid, 'SIGKILL') on
// itself. POSIX reports the signal. Windows has no signals: libuv ends the
// process with TerminateProcess and exit code 1, and Bun then reports no
// signal, as null from Bun.spawn and undefined from Bun.spawnSync.
export function expectKilled(child: Exited) {
  const ended = {
    exitCode: child.exitCode,
    signalCode: child.signalCode ?? null,
  }

  if (process.platform === 'win32')
    expect(ended).toEqual({ exitCode: 1, signalCode: null })
  else expect(ended.signalCode).toBe('SIGKILL')
}
