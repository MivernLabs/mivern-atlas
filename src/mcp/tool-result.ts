import { inspect } from 'node:util'
import { type TextContent } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { AtlasError } from '../errors/index.ts'
import { writeStderrLine } from '../terminal/index.ts'

export const scopeSchema = z.enum(['project', 'user'])
export const pathInput = z.string().regex(/^[^\u0000]*$/u)

export const readOnly = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const

export async function toolResult<T extends Record<string, unknown>>(
  read: () => Promise<T>,
): Promise<
  | { structuredContent: T; content: TextContent[] }
  | { isError: true; content: TextContent[] }
> {
  try {
    const structuredContent = await read()

    return {
      structuredContent,
      content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    }
  } catch (error) {
    let message = 'Atlas could not complete this request.'

    if (error instanceof AtlasError) {
      message = `[${error.code}] ${error.message}`
    } else {
      writeStderrLine(inspect(error))
    }

    return { isError: true, content: [{ type: 'text', text: message }] }
  }
}
