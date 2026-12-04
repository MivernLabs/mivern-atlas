import { errorMessage } from '../errors/index.ts'
import { UnsafeDestination } from '../files/index.ts'

export class RoutePlanError extends UnsafeDestination {
  constructor(
    readonly requested: string,
    readonly cause: UnsafeDestination,
  ) {
    super(cause.message, { cause })
  }
}

class RoutePlanFailure extends Error {
  constructor(
    readonly requested: string,
    readonly cause: unknown,
  ) {
    super(errorMessage(cause), { cause })
  }
}

export function planRoute<T>(requested: string, plan: () => T): T {
  try {
    return plan()
  } catch (error) {
    if (error instanceof UnsafeDestination)
      throw new RoutePlanError(requested, error)

    throw new RoutePlanFailure(requested, error)
  }
}

export function routePlanError(
  error: unknown,
): RoutePlanError | RoutePlanFailure | undefined {
  if (error instanceof RoutePlanError || error instanceof RoutePlanFailure)
    return error
}

export function routePlanCause(error: unknown): unknown {
  const failure = routePlanError(error)

  return failure ? failure.cause : error
}
