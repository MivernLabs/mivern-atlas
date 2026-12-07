import { expect } from 'bun:test'
import { type explainFixture } from './explain.ts'

type Budget = {
  host: string
  path: string
  bytes: number
  limit: number
  limitSource: string
  over: boolean
  files: { path: string; bytes: number }[]
  inheritedOverage: string[]
  largestSections: { heading: string; bytes: number; command: string }[]
}

export function preview(
  result: ReturnType<ReturnType<typeof explainFixture>['invoke']>,
): Budget[] {
  expect(result.code).toBe(0)

  return JSON.parse(result.stdout).budgets
}
