import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { smokeMcp } from '../../scripts/release/smoke-mcp.mjs'

test(
  'MCP smoke kills a stuck server that ignores SIGTERM',
  { skip: process.platform === 'win32' },
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'atlas-smoke-mcp-'))
    const binary = join(home, 'fake-atlas')

    try {
      writeFileSync(
        binary,
        `#!/bin/sh
exec "$ATLAS_TEST_RUNTIME" -e '
  const fs = require("node:fs")
  process.on("SIGTERM", () => {})
  fs.writeFileSync("started", "")
  setTimeout(() => fs.writeFileSync("expired", ""), 5_000)
'
`,
        { mode: 0o755 },
      )

      await assert.rejects(
        smokeMcp(binary, '0.4.1', {
          cwd: home,
          env: {
            HOME: home,
            USERPROFILE: home,
            ATLAS_TEST_RUNTIME: process.execPath,
          },
          timeout: 2_000,
        }),
        /MCP closed before replying to initialize/,
      )

      assert.ok(
        existsSync(join(home, 'started')),
        'The fake server did not start.',
      )

      assert.ok(
        !existsSync(join(home, 'expired')),
        'The fake server reached its fallback exit.',
      )
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)
