import { existsSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { shellWord } from '../../src/files/index.ts'

// Each shell reads the printed word back as the value. /bin/sh is dash on
// Debian and Ubuntu, which reads no $'...' quoting, and bash on macOS.
const shells = ['/bin/sh', '/bin/dash', '/bin/bash', '/bin/zsh'].filter(
  (shell) => existsSync(shell),
)

const values = [
  'plain/path-1.2',
  'my skill',
  "it's",
  'work tree\r',
  'a\rb\nc\td',
  '\r',
  '-dash\r',
  "-it's\x01",
  'back\\slash %s 100%\x1b',
  'del\x7f',
  '$HOME `pwd` "x"\r',
  'wow!\r!',
]

test.skipIf(shells.length === 0).each(values.map((value) => [value]))(
  'shellWord quotes %p for every POSIX shell',
  (value) => {
    const word = shellWord(value)!
    expect(word).not.toMatch(/[\x00-\x1f\x7f]/)

    // Interactive bash and zsh expand ! inside the double quotes that hold a
    // command substitution.
    if (word.startsWith('"')) expect(word).not.toContain('!')

    for (const shell of shells) {
      const result = Bun.spawnSync([shell, '-c', `printf '%s' ${word}`], {
        env: childEnvironment({}),
      })

      expect(result.stderr.toString()).toBe('')

      expect({ shell, value: result.stdout.toString() }).toEqual({
        shell,
        value,
      })
    }
  },
)

// Command substitution drops trailing newlines, so no word names such a
// value and the caller prints no command.
test('shellWord gives no word for a value that ends with a line break', () => {
  expect(shellWord('/work/review-check\n')).toBeUndefined()
  expect(shellWord('/work/a\nb')).toBeDefined()
})
