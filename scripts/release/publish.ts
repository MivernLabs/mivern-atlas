import { publishOptions, publishRelease } from './publish/index'

await publishRelease(publishOptions(Bun.argv.slice(2)))
