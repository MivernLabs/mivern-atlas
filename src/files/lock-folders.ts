import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readdirSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { stat } from './writes.ts'
import { busy, warnLeftLockFolder } from './lock-moves.ts'
import {
  ownerFile,
  claimName,
  ownerText,
  abandoned,
  claims,
} from './lock-owner.ts'

// Temporary, released and replaced locks, and the folders that claims take
// shape in, sit next to the lock path under the .atlas-write-lock- prefix,
// which the state ignore file covers.
export const asidePrefix = '.atlas-write-lock-'

// The names Atlas gives those folders. Cleanup touches no other folder, so a
// folder that only shares the prefix stays.
const asideName =
  /^\.atlas-write-lock-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// A new folder under a temporary name with this process's owner file. A
// cleanup by another command can remove the folder while it is still empty,
// so Atlas then builds another.
export function buildLock(folder: string): string {
  for (;;) {
    const built = join(folder, `${asidePrefix}${randomUUID()}`)
    mkdirSync(built)

    try {
      writeFileSync(join(built, ownerFile), ownerText(), { flag: 'wx' })

      return built
    } catch (error) {
      if (removeBuilt(built) === 'gone') continue

      throw error
    }
  }
}

// Removes a folder whose owner file this process could not create. 'gone'
// means another command's cleanup removed the folder first. The create fails
// with ENOENT, or EINVAL on macOS, once the folder is gone. On Windows the CI
// failure in issue #107 shows that the folder can still show after the failed
// create and be gone by this rmdir. Windows deletes a folder in two steps, so
// the create likely failed while another command's deletion was pending.
function removeBuilt(built: string): 'removed' | 'gone' {
  try {
    rmdirSync(built)

    return 'removed'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'gone'

    throw error
  }
}

// Deletes the owner and claim files of a lock folder that this process
// moved aside or built, then the folder. rmdir keeps a folder that still
// holds anything, such as a claim that another command is about to remove.
// Another command's cleanup may already have removed the folder once it was
// empty, as after this command's claim moved out of it. On Windows a folder
// or file that another command reads at that moment stays too, and Atlas
// says so. The folder sits aside, and removeLeftovers deletes it once no
// running command holds what it contains.
export function removeOwned(folder: string): void {
  const inUse = 'Windows reports it in use. The next Atlas command deletes it'

  let names: string[]

  try {
    names = readdirSync(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    if (!busy(error)) throw error

    warnLeftLockFolder(folder, inUse)

    return
  }

  for (const name of names) {
    if (name !== ownerFile && !claimName.test(name)) continue

    try {
      rmSync(join(folder, name), { force: true })
    } catch (error) {
      if (!busy(error)) throw error

      warnLeftLockFolder(folder, inUse)

      return
    }
  }

  try {
    rmdirSync(folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOENT') return
    if (!busy(error)) throw error

    warnLeftLockFolder(folder, inUse)
  }
}

// Removes the temporary and replaced lock folders that crashed commands
// left, including the folders that claims take shape in. A folder goes only
// when it is empty, or when it holds only owner and claim files that no
// running command holds. The command holds the lock while it does this. A
// folder that another command just built and has not yet given its owner
// file is empty, so it goes too, and buildLock then builds another. A folder
// whose entries Atlas cannot read stays, so a live owner file is never
// deleted, and the command goes on.
export function removeLeftovers(folder: string): void {
  for (const name of readdirSync(folder)) {
    if (!asideName.test(name)) continue

    const leftover = join(folder, name)
    const found = inspectLeftover(leftover)

    if (found.state !== 'abandoned') continue

    try {
      for (const entry of found.names) rmSync(join(leftover, entry))

      rmdirSync(leftover)
    } catch {
      // Another command removed it first, or it changed. It stays.
    }
  }
}

// The leftover lock folders in folder that Atlas cannot read, which cleanup
// leaves for the user. Doctor names them.
export function unreadableLeftovers(folder: string): string[] {
  if (!stat(folder)?.isDirectory()) return []

  return readdirSync(folder)
    .filter((name) => asideName.test(name))
    .map((name) => join(folder, name))
    .filter((leftover) => inspectLeftover(leftover).state === 'unreadable')
}

// What cleanup does with a leftover folder. Windows reports EPERM, EACCES or
// EBUSY for an entry that another command is deleting or holds open, and
// such a folder stays for this run without a report. A folder or file that
// Atlas cannot read for another reason stays as unreadable.
function inspectLeftover(
  leftover: string,
): { state: 'abandoned'; names: string[] } | { state: 'kept' | 'unreadable' } {
  try {
    if (!stat(leftover)?.isDirectory()) return { state: 'kept' }

    const names = readdirSync(leftover)

    const left =
      claims(names) !== undefined &&
      names.every((entry) => abandoned(join(leftover, entry)))

    return left ? { state: 'abandoned', names } : { state: 'kept' }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code === 'ENOENT' || busy(error)) return { state: 'kept' }

    return { state: 'unreadable' }
  }
}
