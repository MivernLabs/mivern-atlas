import { publishOptions, publishRelease } from './publish/index'

await publishRelease(publishOptions(Bun.argv.slice(2)), {
  // GitHub sets this when the job has the id-token permission.
  trustedPublishing: process.env.ACTIONS_ID_TOKEN_REQUEST_URL !== undefined,
})
