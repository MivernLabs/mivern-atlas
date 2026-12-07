import { dirname, join, relative } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { run, success } from './skills.ts'

export type Change = { path: string; action: string; diff?: string }

export function files(root: string, folder = root): Map<string, string> {
  const result = new Map<string, string>()

  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)

    if (entry.isDirectory()) {
      for (const [file, contents] of files(root, path))
        result.set(file, contents)
    } else if (entry.isFile()) {
      result.set(
        relative(root, path).replaceAll('\\', '/'),
        readFileSync(path).toString('base64'),
      )
    }
  }

  return result
}

export function checkThenApply(
  cwd: string,
  options: { root?: string; flags?: string[] } = {},
): Change[] {
  const { root = cwd, flags = [] } = options
  const before = files(root)
  const checked = run(cwd, 'sync', '--check', '--diff', '--json', ...flags)

  expect(checked.stderr).toBe('')
  expect(checked.code).toBe(3)

  const pending: { status: string; changes: Change[] } = JSON.parse(
    checked.stdout,
  )

  expect(pending.status).toBe('pending')

  const dry = success(cwd, 'sync', '--dry-run', '--json', ...flags)
  expect(JSON.parse(dry.stdout)).toEqual(pending)
  expect(files(root)).toEqual(before)

  success(cwd, 'sync', ...flags)

  const after = files(root)

  const changes = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .map((path) => ({
      path,
      action: !before.has(path)
        ? 'create'
        : !after.has(path)
          ? 'delete'
          : 'change',
    }))
    .map((change) =>
      root === cwd ? change : { ...change, path: '~/' + change.path },
    )
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

  expect(pending.changes).toEqual(changes)

  expect(
    JSON.parse(success(cwd, 'sync', '--check', '--json', ...flags).stdout),
  ).toEqual({
    status: 'clean',
    changes: [],
    budgets: expect.any(Array),
  })

  return changes
}

export function put(
  cwd: string,
  file: string,
  contents: string | Uint8Array,
): void {
  const path = join(cwd, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}
