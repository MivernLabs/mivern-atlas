import { AtlasError } from '../errors/index.ts'
import { mark } from '../output/index.ts'

// The refusal for a guidance write lock that another command holds. `lock`
// is the lock path as the user should type it, such as .atlas/.write-lock.
export function heldLockError(lock: string): AtlasError {
  return new AtlasError('write-lock-held', 'Atlas has a write lock.', {
    why: 'Another Atlas command may still be writing, or an earlier run was interrupted.',
    next: [
      'Wait for the other command to finish.',
      [
        'If no Atlas command is running, remove ',
        mark('path', lock),
        ' and rerun your command.',
      ],
    ],
  })
}
