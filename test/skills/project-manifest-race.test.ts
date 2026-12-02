import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { localPackFolder } from '../../src/skills/load.ts'
import { homesSupport } from '../support/index.ts'

const { directory, test } = homesSupport

test('a project manifest removed after discovery counts as absent', () => {
  const root = directory('atlas-project-')
  const manifest = join(root, 'atlas.json')

  fs.writeFileSync(
    manifest,
    '{"schema":1,"packs":{},"sources":{"local":"catalog"}}',
  )

  const files: {
    lstatSync(
      path: string,
      options: { throwIfNoEntry: false },
    ): fs.Stats | undefined
  } = fs

  const lstat = files.lstatSync

  const spy = spyOn(files, 'lstatSync').mockImplementationOnce(
    (path, options) => {
      expect(path).toBe(manifest)

      const entry = lstat(path, options)

      expect(entry?.isFile()).toBe(true)
      fs.unlinkSync(manifest)

      return entry
    },
  )

  try {
    expect(() => localPackFolder(root, 'local/notes')).toThrow(
      'Configure the source for "local/notes" in atlas.json.',
    )

    expect(spy).toHaveBeenCalledWith(manifest, { throwIfNoEntry: false })
  } finally {
    spy.mockRestore()
  }
})
