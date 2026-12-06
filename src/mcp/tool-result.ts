import { inspect } from 'node:util'
import {
  isInputRequiredResult,
  type InputRequiredResult,
  type TextContent,
} from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  AtlasError,
  causedByAbort,
  errorMessage,
  isUnexpectedError,
} from '../errors/index.ts'
import { withGithubSignal } from '../github/index.ts'
import { writeStderrLine } from '../terminal/index.ts'

export const scopeSchema = z.enum(['project', 'user'])
export const pathInput = z.string().regex(/^[^\u0000]*$/u)

export const readOnly = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const

export async function toolResult<T extends Record<string, unknown>>(
  signal: AbortSignal,
  read: () => Promise<T | InputRequiredResult>,
): Promise<
  | InputRequiredResult
  | { structuredContent: T; content: TextContent[] }
  | { isError: true; content: TextContent[] }
> {
  try {
    const structuredContent = await withGithubSignal(signal, read)

    if (isInputRequiredResult(structuredContent)) return structuredContent

    return {
      structuredContent,
      content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    }
  } catch (error) {
    let message = 'Atlas could not complete this request.'

    if (causedByAbort(error, signal)) {
      message = 'Atlas cancelled this request.'
    } else if (error instanceof AtlasError) {
      message = `[${error.code}] ${error.message}`
    } else if (!isUnexpectedError(error)) {
      message = `[failed] ${errorMessage(error)}`
    } else {
      writeStderrLine(inspect(error))
    }

    return { isError: true, content: [{ type: 'text', text: message }] }
  }
}
