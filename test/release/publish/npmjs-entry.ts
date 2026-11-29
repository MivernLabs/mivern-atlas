import {
  publishOptions,
  publishRelease,
  type PublishOptions,
} from '../../../scripts/release/publish/index'

// Runs publish.ts with the npmjs rules against a local registry. The first
// argument is the mode, and the rest are publish.ts arguments.
const [mode, ...args] = Bun.argv.slice(2)

if (mode !== 'publish' && mode !== 'create' && mode !== 'check')
  throw new Error(`Expected a mode. Got "${mode}".`)

const options: PublishOptions = { ...publishOptions(args), npmjs: true, mode }

await publishRelease(options, {
  trustedPublishing: process.env.ACTIONS_ID_TOKEN_REQUEST_URL !== undefined,
})
