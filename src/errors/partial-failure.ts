import { errorMessage } from './message.ts'

// A command that finished one part of its work and failed another. The CLI
// prints the output of the finished part, then the failure, and exits 1.
export class PartialFailure extends Error {
  readonly output: string

  constructor(output: string, cause: unknown) {
    super(errorMessage(cause), { cause })
    this.output = output
  }
}
