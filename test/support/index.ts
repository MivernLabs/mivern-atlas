// Each support module keeps its own helpers and fixture list, and several use
// the same names (cli, fixture, runner), so the index exposes one namespace
// per module and a suite destructures what it needs.
import * as cli from './cli.ts'
import * as github from './github.ts'
import * as guidance from './guidance.ts'
import * as homes from './homes.ts'
import * as keptRemoval from './kept-removal.ts'
import * as linkedHome from './linked-home.ts'
import * as lock from './lock.ts'
import * as personalProfile from './personal-profile.ts'
import * as schema from './schema.ts'
import * as scopes from './scopes.ts'
import * as skills from './skills.ts'

export { addHostBinary } from './host-binaries.ts'
export {
  withoutAccess,
  withoutAttributes,
  withoutWriteAccess,
  deniedError,
} from './access.ts'
export { shownPath } from './shown-path.ts'
export {
  folderDeleteCommand,
  folderMoveCommand,
  linkDeleteCommand,
  powerShellQuoted,
  powerShellWord,
  shellArgument,
  shellQuoted,
} from './delete-commands.ts'
export { expectKilled } from './killed.ts'
export { childEnvironment } from './child-environment.ts'
export { linuxHandlesInTmp } from './file-handle.ts'
export {
  single,
  paste,
  pastePowerShell,
  pasteCommand,
  powerShellTimeout,
} from './paste.ts'

export {
  cli as cliSupport,
  github as githubSupport,
  guidance as guidanceSupport,
  homes as homesSupport,
  keptRemoval as keptRemovalSupport,
  linkedHome as linkedHomeSupport,
  lock as lockSupport,
  personalProfile as personalProfileSupport,
  schema as schemaSupport,
  scopes as scopesSupport,
  skills as skillsSupport,
}
export { diagnosticRow } from './diagnostic-row.ts'
