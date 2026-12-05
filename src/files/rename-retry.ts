// Windows can refuse a rename while another process holds an open handle.
// MoveFileExW reports access denied or a sharing violation for the same case.
const busyCodes = new Set(['EPERM', 'EACCES', 'EBUSY', 'WIN32_5', 'WIN32_32'])

export type RenameOptions = {
  platform?: NodeJS.Platform | undefined
  rename?: ((from: string, to: string) => void) | undefined
}

export function busy(error: unknown, platform = process.platform): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code

  return platform === 'win32' && code !== undefined && busyCodes.has(code)
}

// A false check stops the move. Only errors from the move itself enter the
// retry loop or reach the caller's error mapper.
export function retryRename(
  rename: () => void,
  check: () => boolean,
  {
    platform = process.platform,
    mapError = (error) => error,
  }: {
    platform?: NodeJS.Platform | undefined
    mapError?: (error: unknown) => unknown
  } = {},
): boolean {
  let deadline: number | undefined
  let firstFailure: unknown

  for (let delay = 1; ; delay = Math.min(delay * 2, 50)) {
    if (!check()) return false

    try {
      rename()

      return true
    } catch (error) {
      if (!busy(error, platform)) throw mapError(error)

      const now = performance.now()

      if (deadline === undefined) {
        deadline = now + 1000
        firstFailure = error
      }

      const remaining = deadline - now

      if (remaining <= 0) throw mapError(firstFailure)

      Bun.sleepSync(Math.min(delay, remaining))
    }
  }
}
