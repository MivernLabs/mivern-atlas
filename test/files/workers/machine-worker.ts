import { mock } from 'bun:test'

// Prints the machine identity of a Mac where ioreg fails and scutil still
// gives a LocalHostName, which another Mac can share. Run it with bun test,
// which applies the mock to node:child_process.
mock.module('node:child_process', () => ({
  spawnSync(command: string) {
    if (command.includes('ioreg')) return { status: 1, stdout: '' }

    return { status: 0, stdout: 'shared-name\n' }
  },
}))

const { machineIdentity } = await import('../../../src/files/machine.ts')

process.stdout.write(`${String(machineIdentity())}\n`)
