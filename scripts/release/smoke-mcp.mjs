import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

export async function smokeMcp(binary, version, options) {
  const child = spawn(binary, ['mcp', 'serve'], {
    timeout: 30_000,
    ...options,
    stdio: ['pipe', 'pipe', 'inherit'],
    killSignal: 'SIGKILL',
    windowsHide: true,
  })

  const output = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const lines = output[Symbol.asyncIterator]()
  const closed = once(child, 'close')

  const inputError = once(child.stdin, 'error').then(([error]) => {
    throw error
  })

  function send(message) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }

  async function request(id, method, params) {
    send({ id, method, params })
    const { done, value } = await lines.next()
    assert.equal(done, false, `MCP closed before replying to ${method}.`)
    const reply = JSON.parse(value)
    assert.equal(reply.jsonrpc, '2.0')
    assert.equal(reply.id, id)
    assert.equal(reply.error, undefined, JSON.stringify(reply.error))

    return reply.result
  }

  async function exchange() {
    const initialized = await request(1, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'atlas-release-smoke', version: '1.0.0' },
    })

    assert.deepEqual(initialized.serverInfo, { name: 'atlas', version })
    assert.equal(initialized.protocolVersion, '2025-11-25')
    send({ method: 'notifications/initialized' })

    const { tools } = await request(2, 'tools/list')

    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'doctor',
      'explain',
      'propose_rule',
      'rules',
    ])

    const doctor = await request(3, 'tools/call', {
      name: 'doctor',
      arguments: {},
    })

    assert.notEqual(doctor.isError, true)
    assert.equal(doctor.structuredContent.schema, 1)
    assert.ok(doctor.structuredContent.diagnostics.length > 0)

    assert.deepEqual(
      JSON.parse(doctor.content[0].text),
      doctor.structuredContent,
    )

    child.stdin.end()

    assert.equal(
      (await lines.next()).done,
      true,
      'Unexpected MCP output after doctor.',
    )
  }

  try {
    const [, [code, signal]] = await Promise.all([
      Promise.race([exchange(), inputError]),
      closed,
    ])

    assert.equal(signal, null)
    assert.equal(code, 0)
  } finally {
    output.close()

    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await closed.catch(() => undefined)
    }
  }
}
