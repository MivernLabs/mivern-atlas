import { expect } from 'bun:test'
import { type HostBudget } from '../../src/project/budgets/index.ts'
import { type explainFixture } from './explain.ts'

export function preview(
  result: ReturnType<ReturnType<typeof explainFixture>['invoke']>,
): HostBudget[] {
  expect(result.code).toBe(0)

  return JSON.parse(result.stdout).budgets
}
