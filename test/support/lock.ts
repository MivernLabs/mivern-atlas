export const directories: string[] = []

export const commit = '0123456789abcdef0123456789abcdef01234567'

export function failure(action: () => unknown) {
  try {
    action()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected the call to throw.')
}
