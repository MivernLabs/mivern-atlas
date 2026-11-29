import { errorMessage } from './message.ts'

// A command that finished one part of its work and failed another. The CLI
// prints the output of the finished part, then the failure, and exits 1.
export class PartialFailure extends Error {
  readonly output: string

  // next is the step that finishes the command, added after the failure.
  constructor(output: string, cause: unknown, next?: string) {
    super(
      next === undefined
        ? errorMessage(cause)
        : `${errorMessage(cause)} ${next}`,
      { cause },
    )

    this.output = output
  }
}
