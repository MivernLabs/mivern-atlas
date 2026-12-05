import { win32 } from 'node:path'
import { expect, test } from 'bun:test'
import { temporaryDirectory } from '../../src/files/temporary-directory.ts'

test.each([true, false])(
  'uses ordinary paths in mkdtemp errors with escaped message %p',
  (escaped) => {
    const prefix = win32.join('C:\\', 'long $& path', '.atlas-write-')
    const template = win32.toNamespacedPath(prefix) + 'XXXXXX'

    const show = (path: string) =>
      escaped ? path.replaceAll('\\', '\\\\') : path

    const failure = Object.assign(
      new Error(`ENOENT mkdtemp '${show(template)}'`),
      {
        code: 'ENOENT',
        path: template,
      },
    )

    let thrown: unknown

    try {
      temporaryDirectory(prefix, {
        path: win32,
        make(input) {
          expect(input + 'XXXXXX').toBe(template)
          throw failure
        },
      })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBe(failure)
    expect(failure.message).toBe(`ENOENT mkdtemp '${show(prefix)}XXXXXX'`)
    expect(failure.path).toBe(prefix + 'XXXXXX')
  },
)
