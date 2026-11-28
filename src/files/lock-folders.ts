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
      // macOS can report EINVAL instead of ENOENT for a folder that another
      // command removed while this one created the file in it.
      if (!stat(built)) continue

      rmdirSync(built)

      throw error
    }
  }
}

// Deletes the owner and claim files of a lock folder that this process
// moved aside or built, then the folder. rmdir keeps a folder that still
// holds anything, such as a claim that another command is about to remove.
// Another command's cleanup may already have removed the folder once it was
// empty, as after this command's claim moved out of it.
export function removeOwned(folder: string): void {
  let names: string[]

  try {
    names = readdirSync(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return

    throw error
  }

  for (const name of names)
    if (name === ownerFile || claimName.test(name))
      rmSync(join(folder, name), { force: true })

  try {
    rmdirSync(folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code !== 'ENOTEMPTY' && code !== 'EEXIST' && code !== 'ENOENT')
      throw error
  }
}

// Removes the temporary and replaced lock folders that crashed commands
// left, including the folders that claims take shape in. A folder goes only
// when it is empty, or when it holds only owner and claim files that no
// running command holds. The command holds the
// lock while it does this, and a command that is still building or taking a
// lock is running, so its folder stays.
export function removeLeftovers(folder: string): void {
  for (const name of readdirSync(folder)) {
    if (!asideName.test(name)) continue

    const leftover = join(folder, name)

    if (!stat(leftover)?.isDirectory()) continue

    let names: string[]

    try {
      names = readdirSync(leftover)
    } catch {
      continue
    }

    const left =
      claims(names) !== undefined &&
      names.every((entry) => abandoned(join(leftover, entry)))

    if (!left) continue

    try {
      for (const entry of names) rmSync(join(leftover, entry))

      rmdirSync(leftover)
    } catch {
      // Another command removed it first, or it changed. It stays.
    }
  }
}
