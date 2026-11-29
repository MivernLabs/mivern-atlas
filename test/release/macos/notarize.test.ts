import { expect, test } from 'bun:test'
import { parseSubmission } from '../../../scripts/release/notarize'

test('reads the submission object that notarytool prints', () => {
  expect(
    parseSubmission(
      '{"id":"41860bbd","status":"Accepted","message":"Processing complete"}',
    ),
  ).toEqual({
    id: '41860bbd',
    status: 'Accepted',
    message: 'Processing complete',
  })
})

test.each(['', 'Error: no such key', 'null', '42', '"Accepted"', '[]'])(
  'treats %p as no result',
  (output) => {
    expect(parseSubmission(output)).toBeUndefined()
  },
)
