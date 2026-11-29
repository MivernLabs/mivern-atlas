import { afterEach, beforeEach, expect, test } from 'bun:test'
import { withProgress } from '../../src/output/index.ts'

const inheritedCI = process.env.CI
const inheritedTerm = process.env.TERM

beforeEach(() => {
  delete process.env.CI
  process.env.TERM = 'xterm-256color'
})

afterEach(() => {
  if (inheritedCI === undefined) delete process.env.CI
  else process.env.CI = inheritedCI

  if (inheritedTerm === undefined) delete process.env.TERM
  else process.env.TERM = inheritedTerm
})

function setup(
  isTTY = true,
  env: NodeJS.ProcessEnv = { TERM: 'xterm-256color' },
) {
  const writes: string[] = []
  const controller = new AbortController()
  let start: (() => void) | undefined

  const write = (text: string | Uint8Array) => {
    writes.push(text.toString())

    return true
  }

  return {
    writes,
    controller,
    advance: () => start?.(),
    options: {
      signal: controller.signal,
      enabled: true,
      stream: {
        isTTY,
        columns: 80,
        write,
        cursorTo: () => write('\x1b[1G'),
        moveCursor: () => write('\x1b[1A'),
        clearLine: () => write('\x1b[0K'),
      },
      env,
      schedule(callback: () => void, delay: number) {
        expect(delay).toBe(200)
        expect(start).toBeUndefined()
        start = callback

        return () => {
          start = undefined
        }
      },
    },
  }
}

test.each([
  [false, {}],
  [true, { CI: '1' }],
  [true, { CI: '' }],
  [true, { TERM: 'dumb' }],
])(
  'skips the spinner for this stream and environment %#',
  async (isTTY, env) => {
    const { options, writes, advance } = setup(isTTY, env)

    await withProgress(options, async (progress) => {
      expect(progress).toBeUndefined()
      advance()
    })

    expect(writes).toEqual([])
  },
)

test('cancels the pending frame when GitHub work finishes before 200 ms', async () => {
  const { options, writes, advance } = setup()

  const result = await withProgress(options, async (progress) => {
    progress?.(['Downloading the react skill'])

    return 42
  })

  advance()
  expect(result).toBe(42)
  expect(writes).toEqual([])
})

test('renders the latest text and clears the line after success', async () => {
  const { options, writes, advance } = setup(true, {
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  })

  await withProgress(options, async (progress) => {
    progress?.('Checking 2 packs for updates')
    progress?.('Resolving team/review from github.com/acme/guidance')
    expect(writes).toEqual([])
    advance()

    expect(writes.join('')).toContain(
      '\x1b[38;2;115;133;255m⠋\x1b[39m Resolving team/review',
    )

    progress?.('Downloading the react skill')
    expect(writes.join('')).toContain('Downloading the react skill')
  })

  expect(writes.join('')).not.toContain('Checking 2 packs')
  expect(writes.slice(-3)).toEqual(['\x1b[?25h', '\x1b[1G', '\x1b[0K'])
})

test('clears the line after failure before the caller sees the error', async () => {
  const { options, writes, advance } = setup()

  await expect(
    withProgress(options, async (progress) => {
      progress?.('Checking 1 pack for updates')
      advance()
      throw new Error('Request failed.')
    }),
  ).rejects.toThrow('Request failed.')

  expect(writes.join('')).toContain('\x1b[34m⠋\x1b[39m Checking 1 pack')
  expect(writes.slice(-3)).toEqual(['\x1b[?25h', '\x1b[1G', '\x1b[0K'])
})

test('uses ASCII frames without Unicode and leaves those frames uncolored with NO_COLOR', async () => {
  const { options, writes, advance } = setup(true, {
    TERM: 'linux',
    NO_COLOR: '1',
    FORCE_COLOR: '1',
  })

  await withProgress(options, async (progress) => {
    progress?.('Checking 1 pack for updates')
    advance()
  })

  expect(writes).toContain('- Checking 1 pack for updates')
  expect(writes.join('')).not.toContain('\x1b[34m')
})

test('clears immediately on abort and ignores late progress while the command unwinds', async () => {
  const { options, writes, advance, controller } = setup()

  await withProgress(options, async (progress) => {
    progress?.('Checking 1 pack for updates')
    advance()
    controller.abort()
    expect(writes.slice(-3)).toEqual(['\x1b[?25h', '\x1b[1G', '\x1b[0K'])
    progress?.('Late progress')
  })

  expect(writes.join('')).not.toContain('Late progress')
})

test('one stream shares a spinner across nested scopes', async () => {
  const { options, writes, advance } = setup()

  await withProgress(options, async (outer) => {
    outer?.('Outer work')
    advance()

    await withProgress(options, async (inner) => {
      inner?.('Inner work')
    })

    expect(writes.filter((text) => text === '\x1b[?25l')).toHaveLength(1)
    expect(writes.join('')).toContain('Inner work')
    expect(writes).not.toContain('\x1b[?25h')
  })

  expect(writes.filter((text) => text === '\x1b[?25h')).toHaveLength(1)
})

test('one stream keeps its spinner until the last concurrent scope settles', async () => {
  const { options, writes, advance } = setup()
  const firstFinished = Promise.withResolvers<void>()
  const lastFinished = Promise.withResolvers<void>()

  const first = withProgress(options, async (progress) => {
    progress?.('First request')
    advance()
    await firstFinished.promise
  })

  const last = withProgress(options, async (progress) => {
    progress?.('Last request')
    await lastFinished.promise
  })

  try {
    firstFinished.resolve()
    await first

    expect(writes.filter((text) => text === '\x1b[?25l')).toHaveLength(1)
    expect(writes.join('')).toContain('Last request')
    expect(writes).not.toContain('\x1b[?25h')
  } finally {
    lastFinished.resolve()
    await last
  }

  expect(writes.filter((text) => text === '\x1b[?25h')).toHaveLength(1)
})

test.each([false, true])(
  'ignores late progress whether a frame started or not %#',
  async (started) => {
    const { options, writes, advance } = setup()

    const report = await withProgress(options, async (onProgress) => {
      if (started) {
        onProgress?.('Started work')
        advance()
      }

      return onProgress
    })

    const before = [...writes]
    report?.('Late progress')
    advance()
    expect(writes).toEqual(before)
  },
)

test('uses the injected environment for interactivity even when the process has CI and TERM=dumb', async () => {
  process.env.CI = '1'
  process.env.TERM = 'dumb'

  const { options, writes, advance } = setup(true, {
    CI: undefined,
    TERM: 'xterm-256color',
  })

  await withProgress(options, async (progress) => {
    progress?.('Checking pack versions')
    advance()
    expect(process.env.CI).toBe('1')
    expect(process.env.TERM).toBe('dumb')
  })

  expect(writes.join('')).toMatch(
    /⠋\x1b\[39m Checking pack versions\x1b\[\?2026l/,
  )

  expect(writes.slice(-3)).toEqual(['\x1b[?25h', '\x1b[1G', '\x1b[0K'])
})

test('runs without progress when the command was already interrupted', async () => {
  const { options, writes, controller, advance } = setup()
  controller.abort()

  await withProgress(options, async (progress) => {
    expect(progress).toBeUndefined()
    advance()
  })

  expect(writes).toEqual([])
})

test('ends synchronized output again before it shows the cursor', async () => {
  const { options, writes, advance } = setup()

  await withProgress(options, async (progress) => {
    progress?.('Resolving team/review from github.com/acme/guidance')
    advance()
  })

  const count = (code: string) =>
    writes.filter((write) => write === code).length

  const show = writes.lastIndexOf('\x1b[?25h')

  expect(count('\x1b[?2026l')).toBeGreaterThan(count('\x1b[?2026h'))
  expect(writes.slice(0, show).at(-1)).toBe('\x1b[?2026l')
})
