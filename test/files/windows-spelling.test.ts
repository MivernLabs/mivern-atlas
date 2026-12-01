import { expect, test } from 'bun:test'
import {
  driveExists,
  driveRoot,
  mountPointTarget,
  volumeGuidTarget,
  type WindowsVolumeCalls,
  WindowsPathError,
  windowsSpelling,
} from '../../src/files/index.ts'
import {
  linkFolderOnDisk,
  windowsLinkPath,
} from '../../src/skills/windows-link-path.ts'

// Windows calls answered from tables, so the spelling rules run on every
// system. Paths absent from realPaths are missing.
function calls(
  realPaths: Record<string, string>,
  mounts: Record<string, string> = {},
  volumes: Record<string, string> = {},
): WindowsVolumeCalls {
  return {
    realPath: (path) => realPaths[path],
    volumePath: (path) =>
      Object.keys(volumes)
        .filter((root) => path.toLowerCase().startsWith(root.toLowerCase()))
        .sort((a, b) => b.length - a.length)[0] ?? 'C:\\',
    mountPoint: (path) => mounts[path],
  }
}

const volume = 'Volume{12ab-34cd}'

test('an existing path takes its native real path', () => {
  const windows = calls({ 'Z:\\links': 'C:\\base\\s\\links' })

  expect(windowsSpelling('Z:\\links', windows)).toBe('C:\\base\\s\\links')
})

test('a missing path takes the native real path of its deepest folder', () => {
  const windows = calls({ 'W:\\': 'C:\\Users\\runneradmin\\home\\' })

  expect(windowsSpelling('W:\\.claude\\CLAUDE.md', windows)).toBe(
    'C:\\Users\\runneradmin\\home\\.claude\\CLAUDE.md',
  )
})

// A junction to a missing folder on a volume GUID path is missing to the
// native call, so its target comes from the reparse data.
test('a broken junction to a volume GUID path follows its target', () => {
  const windows = calls(
    {
      'C:\\home': 'C:\\home',
      [`\\\\?\\${volume}\\`]: 'C:\\',
    },
    { 'C:\\home\\copy': `\\??\\${volume}\\home\\.claude` },
  )

  expect(windowsSpelling('C:\\home\\copy\\CLAUDE.md', windows)).toBe(
    'C:\\home\\.claude\\CLAUDE.md',
  )
})

test('a junction to a volume that no drive mounts keeps its own spelling', () => {
  const windows = calls(
    { 'C:\\home': 'C:\\home' },
    { 'C:\\home\\copy': `\\??\\${volume}\\x` },
  )

  expect(windowsSpelling('C:\\home\\copy\\y', windows)).toBe(
    'C:\\home\\copy\\y',
  )
})

test('a broken junction to a drive path follows its target', () => {
  const windows = calls(
    { 'C:\\home': 'C:\\home' },
    { 'C:\\home\\copy': '\\??\\C:\\home\\.claude' },
  )

  expect(windowsSpelling('C:\\home\\copy\\x', windows)).toBe(
    'C:\\home\\.claude\\x',
  )
})

test('a path Windows cannot read stops with a typed error', () => {
  const windows: WindowsVolumeCalls = {
    ...calls({}),
    realPath(path) {
      throw new WindowsPathError(path, 'ERROR_ACCESS_DENIED')
    },
  }

  expect(() => windowsSpelling('C:\\home\\x', windows)).toThrow(
    WindowsPathError,
  )
})

// A junction loop has no real path, as a link loop has none, so it keeps its
// own spelling and the write goes on.
test.each([
  ['a junction to itself', { 'C:\\a': '\\??\\C:\\a' }],
  [
    'two junctions to each other',
    { 'C:\\a': '\\??\\C:\\b', 'C:\\b': '\\??\\C:\\a' },
  ],
])('%s keeps its own spelling', (_, mounts) => {
  const windows = calls({ 'C:\\': 'C:\\' }, mounts)

  expect(windowsSpelling('C:\\a\\x', windows)).toBe('C:\\a\\x')
})

test('a chain of more than 40 mount points stops with a typed error', () => {
  const mounts = Object.fromEntries(
    Array.from({ length: 41 }, (_, index) => [
      `C:\\m${index}`,
      `\\??\\C:\\m${index + 1}`,
    ]),
  )

  expect(() => windowsSpelling('C:\\m0', calls({}, mounts))).toThrow(
    WindowsPathError,
  )
})

// A link inside a second volume mounted at C:\mnt\data reads a rooted
// target from that mount folder, which the volume path call reports.
test('a rooted target in a folder-mounted volume takes the mount folder', () => {
  const windows = calls(
    { 'C:\\mnt\\data\\skills': 'C:\\mnt\\data\\skills' },
    {},
    { 'C:\\mnt\\data\\': `\\\\?\\${volume}\\` },
  )

  const folder = linkFolderOnDisk('C:\\mnt\\data\\skills', windows)

  expect(windowsLinkPath('\\Users\\u\\.claude', folder)).toBe(
    'C:\\mnt\\data\\Users\\u\\.claude',
  )
})

function reparse(tag: number, target: string): Buffer {
  const name = Buffer.from(target, 'utf16le')
  const data = Buffer.alloc(16 + name.length + 2)
  data.writeUInt32LE(tag, 0)
  data.writeUInt16LE(name.length + 12, 4)
  data.writeUInt16LE(0, 8)
  data.writeUInt16LE(name.length, 10)
  data.writeUInt16LE(name.length + 2, 12)
  data.writeUInt16LE(0, 14)
  name.copy(data, 16)

  return data
}

test('reparse data of a mount point gives its substitute name', () => {
  const target = `\\??\\${volume}\\home\\.claude`

  expect(mountPointTarget(reparse(0xa0000003, target))).toBe(target)
  expect(mountPointTarget(reparse(0xa000000c, target))).toBeUndefined()
  expect(mountPointTarget(reparse(0xa0000003, target), 20)).toBeUndefined()
})

test.each([
  [`\\??\\${volume}\\x\\y`, { name: volume, rest: 'x\\y' }],
  [`\\\\?\\${volume}`, { name: volume, rest: '' }],
  ['\\??\\C:\\x', undefined],
])('the volume GUID target %p reads as %p', (text, parsed) => {
  expect(volumeGuidTarget(text)).toEqual(parsed)
})

// A drive letter that no longer exists reports no real path and no mount
// point, so the path keeps its recorded spelling, as a broken link does.
test('a path on a drive letter that no longer exists keeps its spelling', () => {
  expect(windowsSpelling('D:\\codex\\skills\\x', calls({}))).toBe(
    'D:\\codex\\skills\\x',
  )
})

test.each([
  ['D:\\', true],
  ['D:', true],
  ['D:\\x', false],
  ['\\\\srv\\share\\', false],
])('%p is a drive root: %p', (path, root) => {
  expect(driveRoot(path)).toBe(root)
})

test.each([
  ['C:\\', true],
  ['D:\\', true],
  ['e:\\', false],
  ['A:\\', false],
])('with the drives C and D, %p exists: %p', (root, exists) => {
  expect(driveExists(0b1100, root)).toBe(exists)
})
