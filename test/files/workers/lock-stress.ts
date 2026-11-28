import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { takeLock } from '../../../src/files/write-lock.ts'

// Takes and releases the write lock in folder rounds times. Each round that
// holds the lock writes the inside file exclusively, so a second holder that
// still runs shows up as a double hold. With crash set, a holder sometimes
// kills itself, which leaves a stale lock that the others take over.
const [folder, rounds, crash] = process.argv.slice(2) as [
  string,
  string,
  string,
]

const lock = join(folder, '.atlas', '.write-lock')
const inside = join(folder, 'inside')
const counts: Record<string, number> = {}
const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1)

const report = () =>
  appendFileSync(join(folder, 'results'), JSON.stringify(counts) + '\n')

for (let round = 0; round < Number(rounds); round++) {
  let held

  try {
    held = takeLock(lock, () => new Error('held'))
  } catch (error) {
    count(
      String((error as Error).message) === 'held'
        ? 'held'
        : `error ${String(error)}`,
    )

    continue
  }

  count('acquired')

  try {
    writeFileSync(inside, String(process.pid), { flag: 'wx' })
  } catch {
    const other = Number(readFileSync(inside, 'utf8'))
    let alive = true

    try {
      process.kill(other, 0)
    } catch {
      alive = false
    }

    if (alive) count(`double hold with ${other}`)

    writeFileSync(inside, String(process.pid))
  }

  if (crash === '1' && Math.random() < 0.05) {
    report()
    process.kill(process.pid, 'SIGKILL')
  }

  Bun.sleepSync(Math.random() * 2)
  rmSync(inside)
  held.release()
}

report()
