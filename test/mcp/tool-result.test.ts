import { expect, spyOn, test } from 'bun:test'
import { checkGithubInterrupt } from '../../src/github/index.ts'
import { toolResult } from '../../src/mcp/tool-result.ts'

test('leaves stderr quiet when a signal aborts an in-flight tool', async () => {
  const controller = new AbortController()
  const resume = Promise.withResolvers<void>()
  const stderr = spyOn(process.stderr, 'write').mockReturnValue(true)

  try {
    const result = toolResult(controller.signal, async () => {
      await resume.promise

      try {
        checkGithubInterrupt()
      } catch (cause) {
        throw new Error('Tool read interrupted.', { cause })
      }

      return { schema: 1 }
    })

    controller.abort()
    resume.resolve()

    expect(await result).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Atlas cancelled this request.' }],
    })

    expect(stderr).not.toHaveBeenCalled()
  } finally {
    stderr.mockRestore()
  }
})

test('logs unexpected error details and returns a generic tool error', async () => {
  const stderr = spyOn(process.stderr, 'write').mockReturnValue(true)

  try {
    const result = await toolResult(new AbortController().signal, async () => {
      throw new TypeError('Unexpected diagnostic detail.')
    })

    expect(result).toEqual({
      isError: true,
      content: [
        { type: 'text', text: 'Atlas could not complete this request.' },
      ],
    })

    expect(stderr.mock.calls[0]?.[0]).toContain('Unexpected diagnostic detail.')
  } finally {
    stderr.mockRestore()
  }
})
