// Windows can refuse a rename while another process holds an open handle.
// MoveFileExW reports access denied or a sharing violation for the same case.
const busyCodes = new Set(['EPERM', 'EACCES', 'EBUSY'])

export function busy(error: unknown, platform = process.platform): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code

  return platform === 'win32' && code !== undefined && busyCodes.has(code)
}

// Returns false when the caller's check no longer permits the move. Check
// failures propagate immediately. Only the rename can start another attempt.
export function retryRename(
  rename: () => void,
  check: () => boolean | void,
  platform = process.platform,
): boolean {
  const deadline = performance.now() + 1000
  let firstFailure: unknown

  for (let delay = 1; ; delay = Math.min(delay * 2, 50)) {
    if (firstFailure !== undefined && performance.now() >= deadline)
      throw firstFailure
    if (check() === false) return false

    try {
      rename()

      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code

      const nativeBusy =
        platform === 'win32' && (code === 'WIN32_5' || code === 'WIN32_32')

      if (!busy(error, platform) && !nativeBusy) throw error

      firstFailure ??= error
      const remaining = deadline - performance.now()

      if (remaining <= 0) throw firstFailure

      Bun.sleepSync(Math.min(delay, remaining))
    }
  }
}
