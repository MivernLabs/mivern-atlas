import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'bun:test'

const script = fileURLToPath(
  new URL('../../scripts/release/install-check.mjs', import.meta.url),
)

for (const persistent of [false, true]) {
  test(
    persistent
      ? 'warns about a persistent Windows cleanup lock and preserves the check failure'
      : 'retries a transient Windows cleanup lock',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'atlas-install-cleanup-test-'))

      const preload = `
        import childProcess from 'node:child_process'
        import fs from 'node:fs'
        import { syncBuiltinESMExports } from 'node:module'
        import { basename, join } from 'node:path'

        Object.defineProperty(process, 'platform', { value: 'win32' })
        const mkdtempSync = fs.mkdtempSync
        const unlinkSync = fs.unlinkSync
        const binary = 'atlas-windows-x64.exe'
        let attempts = 0

        fs.mkdtempSync = () => {
          const folder = mkdtempSync(join(${JSON.stringify(root)}, 'atlas-npm-install-'))
          fs.writeFileSync(join(folder, binary), '')
          return folder
        }
        childProcess.spawnSync = () => ({ status: 42, stdout: '', stderr: '' })
        fs.unlinkSync = (path) => {
          if (basename(path.toString()) === binary) {
            attempts++
            if (attempts === 1 || ${persistent}) {
              throw Object.assign(new Error('simulated sharing violation'), { code: 'EBUSY' })
            }
          }
          return unlinkSync(path)
        }

        process.on('exit', () => console.log(attempts))
        syncBuiltinESMExports()
      `

      try {
        const result = spawnSync(
          'node',
          [
            '--import',
            'data:text/javascript,' + encodeURIComponent(preload),
            script,
            root,
            'windows-x64',
            '0.0.0',
          ],
          { encoding: 'utf8', timeout: 10_000 },
        )

        if (result.error) throw result.error

        expect(result.status).toBe(1)
        expect(result.stderr).toContain('Error: npm.cmd failed (42).')

        const remaining = readdirSync(root)

        if (persistent) {
          expect(Number(result.stdout.trim())).toBeGreaterThan(1)
          expect(remaining).toHaveLength(1)

          expect(result.stderr).toContain(
            `Could not remove temporary npm install folder ${join(root, remaining[0]!)} (`,
          )

          expect(result.stderr).toContain('simulated sharing violation')
        } else {
          expect(result.stdout.trim()).toBe('2')
          expect(remaining).toEqual([])
          expect(result.stderr).not.toContain('Could not remove')
        }
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
    15_000,
  )
}
