import { AsyncLocalStorage } from 'node:async_hooks'

const requestSignal = new AsyncLocalStorage<AbortSignal>()

export function withGithubSignal<T>(signal: AbortSignal, run: () => T): T {
  return requestSignal.run(signal, run)
}

export function githubSignal(timeout: AbortSignal): AbortSignal {
  const signal = requestSignal.getStore()

  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export function checkGithubInterrupt(): void {
  requestSignal.getStore()?.throwIfAborted()
}
