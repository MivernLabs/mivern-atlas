import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures, run } = cliSupport

afterEach(removeFixtures)

test('doctor aligns its rows and actions and appends a summary in both color modes', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  rmSync(join(cwd, 'atlas.lock.json'))
  const { ok, fail, info, next } = terminalSymbols()
  const guidance = join(cwd, 'AGENTS.md')
  const bytes = readFileSync(guidance).length.toLocaleString('en-US')
  const codex = `Codex guidance chain uses ${bytes} of 32,768 bytes (default). Atlas measured AGENTS.md (${bytes} bytes).`
  const antigravity = `Antigravity guidance file uses ${bytes} of 24,000 bytes.`

  function doctor(color: boolean, ...args: string[]) {
    const result = Bun.spawnSync([process.execPath, cli, 'doctor', ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: color ? '' : '1', FORCE_COLOR: '1' },
    })

    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toBe('')

    return result.stdout.toString()
  }

  const plain = doctor(false)
  const colored = doctor(true)

  expect(plain).toBe(
    [
      `Atlas doctor ${info} project`,
      '',
      `  ${ok} atlas.json       All pinned packs are available.`,
      `  ${fail} atlas.lock.json  Lock is missing or stale.`,
      `                     ${next} Run atlas sync.`,
      `  ${ok} AGENTS.md        Generated guidance matches the rules and pins.`,
      `  ${ok} CLAUDE.md        Imports root AGENTS.md.`,
      `  ${ok} AGENTS.md        ${codex}`,
      `  ${ok} AGENTS.md        ${antigravity}`,
      '',
      `1 failed ${info} 5 passed`,
      '',
    ].join('\n'),
  )

  expect(colored).toContain(
    `\x1b[31m${fail}\x1b[39m \x1b[36matlas.lock.json\x1b[39m`,
  )

  expect(colored).toContain('Run \x1b[34matlas sync\x1b[39m.')
  expect(Bun.stripANSI(colored)).toBe(plain)

  const json = doctor(true, '--json')
  expect(json).toBe(doctor(false, '--json'))

  expect(JSON.parse(json)).toEqual([
    {
      ok: true,
      file: 'atlas.json',
      message: 'All pinned packs are available.',
      level: 'ok',
    },
    {
      ok: false,
      file: 'atlas.lock.json',
      message: 'Lock is missing or stale. Run atlas sync.',
      level: 'fail',
      action: 'Run atlas sync.',
    },
    {
      ok: true,
      file: 'AGENTS.md',
      message: 'Generated guidance matches the rules and pins.',
      level: 'ok',
    },
    {
      ok: true,
      file: 'CLAUDE.md',
      message: 'Imports root AGENTS.md.',
      level: 'ok',
    },
    { ok: true, file: 'AGENTS.md', message: codex, level: 'ok' },
    { ok: true, file: 'AGENTS.md', message: antigravity, level: 'ok' },
  ])

  expect(Object.keys(JSON.parse(json)[1])).toEqual([
    'ok',
    'file',
    'message',
    'level',
    'action',
  ])

  writeFileSync(
    guidance,
    readFileSync(guidance, 'utf8').replace(
      '<!-- atlas:end -->',
      'Edited guidance.\n<!-- atlas:end -->',
    ),
  )

  const edited = doctor(false)

  expect(edited).toContain(
    `The Atlas section in AGENTS.md was edited.\n                     ${next} Move those edits into .atlas/rules/*.md, then run atlas sync.`,
  )

  expect(JSON.parse(doctor(true, '--json'))[2]).toMatchObject({
    message: expect.stringContaining(
      'The Atlas section in AGENTS.md was edited. Move those edits into .atlas/rules/*.md, then run atlas sync.',
    ),
    action: expect.stringContaining(
      'Move those edits into .atlas/rules/*.md, then run atlas sync.',
    ),
  })
})
