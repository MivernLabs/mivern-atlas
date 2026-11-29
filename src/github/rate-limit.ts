import { AtlasError } from '../errors/index.ts'

export class GithubRateLimitError extends AtlasError {
  constructor(
    context: string,
    private readonly reset: string | undefined,
    private readonly advice: string,
  ) {
    super(
      'github-rate-limit',
      `Could not ${context}. The GitHub API rate limit was reached.`,
      { why: reset, next: [advice] },
    )
  }

  forOperation(context: string): GithubRateLimitError {
    return new GithubRateLimitError(context, this.reset, this.advice)
  }
}
