# Changelog

## [0.5.0] - 2026-12-08

### Added

- `atlas mcp serve` lets coding agents call `explain`, `rules`, `doctor` and `propose_rule` over stdio. Atlas reads the launch project or your personal profile.
- `propose_rule` stages one new or revised authored rule in `.atlas/proposals/` for owner approval. Owners approve or decline it in the host prompt, or manage pending proposals with `atlas rules proposals`, `approve` and `decline`. When the diff passes 8,000 characters, the prompt offers no approve option, and owners approve with the CLI.
- `atlas mcp add`, `remove` and `list` manage stdio MCP server selections in `atlas.json` for all 16 Atlas hosts. Atlas manages Amp, Antigravity, Claude Code, Cursor, Devin Desktop, Factory Droid, Gemini CLI, Junie, Kiro, Muse Code, OpenCode and Zed in project and user scope, and manages Cline, Codex, Copilot CLI and Goose in user scope. `atlas mcp add` without `--host` uses the `hosts` list in a project's `atlas.json` when it exists, and `--host all` selects every host that supports MCP in that scope. `atlas mcp add` exits with a usage error (code 2) and writes nothing when you name a host unsupported in that scope. `atlas mcp list` also warns without failing when another settings layer overrides or merges into a managed Zed, Devin Desktop or Goose entry.
- `atlas sync` applies MCP selections across all 16 hosts, editing host config files directly for Amp, Antigravity, Cursor, Factory Droid, Goose, Junie, Kiro, OpenCode, Zed, Muse Code project `.mcp.json` and the shared Claude Code and Muse Code `.mcp.json` pair, and running the host CLI for Claude Code, Cline, Codex, Copilot CLI, Devin Desktop, Gemini CLI and Muse Code user settings. Atlas updates owned entries in place for every file it edits directly (including project `.mcp.json` and Muse Code user settings) and for Cline, Codex, Devin Desktop and Gemini CLI, and exits with 1 when a host fails. Atlas changes or removes an entry only when this machine's `.atlas/mcp-installs.json` matches it, so matching entries on fresh clones stay unowned. `atlas mcp remove` and `atlas sync` delete unmodified owned entries, keep edited entries and entries shared with another selected host, and drop local records for entries Atlas removed or released.
- `atlas explain` lists inherited guidance files and byte counts above any Atlas project inside a parent repository or home folder for hosts with a known search rule. `atlas explain` reads Gemini CLI `context.fileName` and `context.memoryBoundaryMarkers` when inspecting Gemini discovery, and `atlas explain --json` adds `inheritedGuidance`. The CLI and the `explain` MCP tool report the same data.
- `atlas doctor` reports pending rule proposals, unreadable proposal records, MCP drift and blank `AGENTS.override.md` files that hide `AGENTS.md`.
- `atlas <command> <action> --help` prints usage, options, notes and examples for that action.
- `atlas scope list --json` prints configured paths, packs and rule files, and `atlas --version --json` prints the installed version.

### Changed

- `atlas sync` adds `/mcp-installs.json` and `/proposals/` to `.atlas/.gitignore`. In an existing project, `atlas sync --check` exits with 3 until you run `atlas sync` and commit `.atlas/.gitignore`.
- `atlas doctor` now fails on guidance budget overages for hosts listed in a project's `atlas.json`, so CI jobs that passed on 0.4.1 can fail after upgrading. Atlas warns instead of failing for projects without a `hosts` list, and `atlas sync` still writes files and warns. In personal scope, `atlas doctor --scope user` fails when guidance passes Antigravity's 24,000-byte limit and the profile lists or detects Antigravity.
- `atlas doctor` and `atlas rules` measure the same Codex instruction chain as `atlas explain`. The chain includes inherited files and follows Codex root markers, fallback names and trusted project configuration. Atlas skips an ancestor link that points into another folder, which Codex follows.
- `atlas doctor` and `atlas sync` read the Codex `project_doc_max_bytes` setting on this machine, while `atlas explain` and `atlas rules` use the default budgets. On a budget overage, `atlas doctor` and `atlas sync` name the largest enabled pack sections, or point to authored rule folders or other content.
- Atlas writes `schema: 3` in `atlas.json` when the manifest selects at least one MCP server, and writes `schema: 2` again after you remove the last selection. Atlas 0.4 and earlier reject schema 3, so upgrade Atlas on every machine and CI runner that shares the project or profile before adding an MCP server.
- `atlas rules --json` adds `schema: 1`, which Atlas keeps when adding fields. `atlas sync` JSON previews add `budgets` and `mcp`, and `atlas doctor --json` adds `why` and `next` on diagnostics that carry recovery steps.
- Atlas prints error codes in square brackets at the end of stderr error messages. Include the code when you search for an error or report an issue.
- Atlas builds the standalone binaries with Bun bytecode. The macOS arm64 benchmark in #310 measured `atlas --version` startup falling from 32.4 ms to 13.0 ms, with each binary growing by about 4.3 MB.

### Fixed

- The last `--color` or `--no-color` flag now overrides `NO_COLOR` and `FORCE_COLOR`.
- Atlas handles `SIGHUP` on macOS and Linux by aborting active work, releasing write locks and exiting with code 129.

### Known issues

- Atlas stores absolute config paths in `.atlas/mcp-installs.json`, so moving or copying a project or changing `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`, `COPILOT_HOME`, `XDG_CONFIG_HOME`, `APPDATA`, `GOOSE_PATH_ROOT`, `CLINE_MCP_SETTINGS_PATH`, `CLINE_DATA_DIR` or `CLINE_DIR` breaks existing records. Every `atlas sync` and `atlas doctor` run fails until you delete the stale record from `.atlas/mcp-installs.json` by hand.
- An interrupted host write or a failed `.atlas/mcp-installs.json` save can leave an MCP server outside Atlas ownership. Atlas treats a matching new entry without a local record as unowned, so removing the selection later leaves it in the host config, and reports a replacement whose receipt was not saved as edited. Confirm the entry in the host config, remove it in the host and rerun `atlas sync` to restore Atlas ownership.
- Claude Code and Copilot CLI refuse to replace an existing MCP entry in `~/.claude.json` or `~/.copilot/mcp-config.json`. Atlas asks the host CLI to remove the entry and then add it again, so a failure between those steps leaves the entry missing until the next `atlas sync` adds it back. Atlas replaces owned entries in place for project `.mcp.json`, Cline, Codex, Devin Desktop, Gemini CLI, Muse Code user settings and every host whose config file Atlas edits directly.
- Without a `hosts` list in `atlas.json`, running `atlas mcp add` without `--host` in a project targets all 12 project-capable hosts and writes up to 11 host config files. Set `hosts` in `atlas.json` before your first `atlas mcp add` to limit which files Atlas creates.
- After adding and removing an entry in Zed's `settings.json`, a one-line `context_servers` object with a trailing comma keeps a line break and indentation before the closing braces. The JSONC data is unchanged.
- Zed installed through Flatpak reads `~/.var/app/dev.zed.Zed/config/zed`, which Atlas does not manage.
- In Goose's `config.yaml`, a file holding only `extensions: {}` becomes `{}` after an add and a remove. Both represent no extensions.
- Atlas refuses to edit a Goose `config.yaml` whose `extensions` value is a flow mapping such as `extensions: { a: ... }` and leaves the file unchanged. Convert `extensions` to a block mapping before running Atlas.
- On Windows when `APPDATA` is unset and Roaming AppData is redirected, Goose can read the Windows known-folder path while Atlas uses `<home>\AppData\Roaming\Block\goose\config\config.yaml`. Set `APPDATA` or `GOOSE_PATH_ROOT` if those paths differ.
- Atlas refuses Devin Desktop in user scope with `--home` on Windows because Devin may ignore the overridden `APPDATA` and edit the real user config.
- Devin Desktop imports `.mcp.json` and `.zed/settings.json` by default. Removing Devin Desktop from a selection does not stop Devin from loading a server that Claude Code, Muse Code or Zed still defines in those files.
- OpenCode MCP management follows an absolute `XDG_CONFIG_HOME`, while Atlas still looks for OpenCode user guidance at `~/.config/opencode/AGENTS.md`.

## [0.4.1] - 2026-12-06

### Fixed

- When an installed skill copy outside a Git work tree differs from its lock only in line endings, Atlas prints a delete command and a scoped `atlas sync` command. Atlas prints the delete command only when Git confirms the folder is outside a work tree and local install records prove Atlas created it. The path must also have no links, and the folder must neither be nor hold a selected or loaded skill source.

## [0.4.0] - 2026-12-06

### Added

- Atlas reads private GitHub catalogs and skills using `GH_TOKEN`, `GITHUB_TOKEN`, the `gh` login for `github.com`, or Git over HTTPS or SSH, in that order. Credential errors name the source Atlas used, and Atlas never prompts for credentials.
- `atlas pack validate [<dir>]` checks every version in a local catalog before publishing and reports descriptor, instruction, and skill problems with their paths and fixes. Use `--json` to read the validation report in CI.
- `atlas source list` lists configured catalogs offline and supports JSON. `atlas source update` verifies every affected pack and skill pin before moving a GitHub alias, and `atlas source remove` unregisters unused aliases.
- `atlas skill list` shows selected skills, revisions, and hosts offline and supports JSON. `atlas skill update` refreshes selections from their recorded sources, supports a dry run, and runs the same copy checks as `atlas skill add`.
- `atlas sync --check` exits with code 3 when a sync would change files, including caches, local records, or interrupted skill journals. `--diff` lists planned file changes, and `--diff-text` adds available text diffs. Both previews leave files untouched and support `--json`.
- `atlas explain [<path>]` shows applicable rules, pack sources, section status, host guidance files and byte limits, and installed Atlas skills. Atlas reads local state and verified caches without writing files or making network requests. Repeat `--host` to narrow the report, and use `--json` to read it from a script.
- `atlas import` previews authored instructions from existing agent files and creates rule files for a project, a configured path, or a personal profile when you apply the import. Atlas skips generated guidance and reports which source lines you can remove after review.

### Fixed

- `atlas sync` leaves CRLF checkouts of current Atlas state and guidance unchanged and preserves their line endings when updating them. `atlas init` adds Git attributes to preserve the bytes of shared state and local skills. When a local source differs from its pin only in line endings, Atlas shows how to restore the pinned bytes.
- On Windows, Atlas retries moving a file or skill folder for up to 1 second when another program, such as antivirus software, holds it. Before each attempt, Atlas checks that the source and destination are still the entries it expects.
- `atlas sync` writes scoped guidance on Windows when a path exceeds 260 characters, including with `LongPathsEnabled` off.

### Known issues

- When an installed skill copy outside a Git work tree differs from its lock only in line endings (such as LF to CRLF), `atlas sync`, `atlas doctor`, and the skill commands stop with `Skill "<name>" differs from its lock only in line endings.` Atlas prints no restore command there and tells you to restore the pinned bytes from the original source, then rerun `atlas sync`. Inside a Git work tree, Atlas prints `.gitattributes` rules and an exact `git restore` command, and Atlas plans to add outside-tree recovery in 0.4.1.

## [0.3.1] - 2026-12-05

### Added

- Atlas adds `graphql-api@1.2.0` with a `Resolution and loading` section covering list-field fan-out, request-scoped batch loaders, per-field complexity cost, and query-count tests.
- `atlas rules disable`, `atlas rules enable`, and `atlas rules -i` toggle pack sections for the root, a scope, or a personal profile. `disable` and `enable` accept `--occurrence` for repeated headings and `--json`, while `atlas rules -i` previews projected bytes and syncs on Enter. Atlas stores disabled headings under `disabled` in `atlas.json` without changing lock hashes, and `atlas remove` clears removed entries and drops empty `disabled`.
- Atlas omits disabled sections from rendered guidance and writes a `<!-- disabled: "Heading" -->` comment after the pack marker. When omitting a section would change kept Markdown, break a link definition, or hit an unclosed block, Atlas renders the whole pack and warns in `atlas sync` and `atlas doctor`. Manifests with `disabled` require Atlas 0.3.1 or later, while manifests without it still work in 0.3.0.
- `atlas rules` marks disabled sections with `◯`, lists them by name, and excludes them from budgets. `atlas rules --json` sets `enabled` to `false` only for omitted sections, leaves every section enabled when filtering is unsafe, and adds 1-based `occurrence` for repeated headings. `atlas update --dry-run` previews broken or shifted `disabled` entries, `--json` groups them under `disabled.missing`, `disabled.ambiguous`, and `disabled.shifted`, and `atlas update` warns about them after writing.
- `atlas sync` warns on stderr about unresolved `disabled` entries and exits with code 0. `atlas doctor` checks every `disabled` list, names the closest heading when one exists, and prints `atlas rules enable` commands using a quoted `"--"` before headings starting with `-`. Clear ambiguous entries first, then disable them with `--occurrence`, or remove the stale entry from `disabled` in the manifest Atlas names when Atlas cannot print a command.

### Changed

- `atlas sync` and `atlas remove` still write guidance when a skill fails to load or plan its install, leaving skills unchanged and exiting with code 1. Both commands report each load failure or the first install-planning failure on stderr, and `atlas sync --dry-run` prints the same lines, writes nothing, and exits with code 1. Follow the reported recovery step, then rerun `atlas sync` in the same scope to finish.
- `atlas remove` saves `atlas.json` without the removed pack and lists the remaining changed selections when other changed local pins block sync. When a pinned local pack changes, Atlas prints scoped `atlas remove` and `atlas add` commands to accept the current contents at the pinned version. Run every listed `atlas remove` command before any `atlas add` command, or restore the pinned contents, then rerun `atlas sync` in the same scope.
- Atlas stages guidance, `.atlas/.gitignore`, scope records, manifests, and lock files before replacing them. If publication fails, Atlas tries to restore files it already changed, leaves concurrent edits in place, omits rolled-back files from sync output, and names any path kept for recovery. On disks without hard links, restored files get new identities, so scope receipts no longer prove ownership.
- Atlas fetches pinned GitHub pack catalogs in a fixed number of requests and caches each listing by commit. GitHub listings require a complete recursive tree and a repository archive of at most 64 MiB before and after decompression.
- Atlas rejects invalid UTF-8 in state, rule, local pack, and `SKILL.md` files, naming each file and keeping undecodable skill journals for inspection. Save rule files as UTF-8. If an earlier Atlas release pinned a local pack from a non-UTF-8 file, save it as UTF-8, then run `atlas remove <pack>` and `atlas add <pack>`.
- Atlas parses pack sections with Bun's CommonMark parser and aligns `atlas update` summary headings with `atlas rules`. Atlas handles HTML blocks, list-item fences and comments, `---` headings, bare carriage returns, and backslash escapes. Update summaries label bare `##` as `(empty heading)` and `## A ##` as `A`, and count case-only or spacing-only edits as changed headings.
- Atlas ignores Python bytecode caches for scripts a pinned skill ships when checking installed copies. Updates and removals clean up those caches, while Atlas still reports other edits.
- Atlas uses project-relative or personal profile paths when naming state files in errors, and repeats scope and `--home` options in printed rerun steps across commands. Atlas prints `--home=` for an empty home, uses `=` when `--home` or `--path` starts with `-`, and places a positional scope folder starting with `-` after `--`, quoted for PowerShell. Atlas also names sources and hosts in lock and adoption steps, and states required scope and home options in words when it cannot print shell options.

### Fixed

- `atlas doctor` checks `atlas.json` and write locks in sync's order, failing only the first stop with sync's message and suppressing misleading missing-copy or leftover-copy errors. Doctor warns on later stops, keeps repair advice for stale guidance or locks, and fails a `.atlas/.gitignore` that sync cannot update without a profile. Doctor skips unreadable host skill folders not needed by any selection, record, or pending removal, and names each skipped folder once instead of failing with raw `EACCES` or `EPERM`.
- `atlas sync --offline` makes no GitHub request when a skill catalog alias switches from local to GitHub without a cache and tells you to run `atlas sync` online first.
- `atlas sync`, its dry run, `atlas skill add`, `atlas skill remove`, and `atlas doctor` stop before changing files when removal recovery cannot restore a staged copy. Atlas names blocking entries, missing paths, changed links, or `ENOTDIR` and `ELOOP` blocks. If Atlas cannot identify the change, put each link and folder along the recorded path back as it was, then rerun `atlas sync` in the same scope.
- Atlas flushes skill journals and skill state to disk to reduce power-loss corruption. `atlas sync` restores complete backups with matching pins, keeps partial backups and journals until repaired, and deletes only empty staging folders when dropping interrupted records. Atlas prints restore commands only for complete `previous` backups at unlinked paths with a recorded staging identity.
- Atlas withholds unsafe delete or move commands for copies holding selected sources, unrecorded copies without matching markers, nonempty or unreadable staging folders, and paths under linked parents. On case-insensitive or accent-normalizing disks, Atlas prints rename steps instead of link errors for case-only renames.
- `atlas sync`, its dry run, `atlas skill add`, `atlas skill remove`, and `atlas doctor` reject invalid or incomplete skill journals and name the file for inspection. They treat malformed, directory-replaced, or symlink-replaced `.atlas-skill.json` files as edited markers instead of failing with raw JSON errors. Atlas leaves those copies in place and prints reinstall or delete steps.
- Atlas replaces raw `EACCES`, `EPERM`, and `ENOENT` errors with named paths and recovery steps for unreadable or unwritable state files, rule files, local catalogs, pack descriptors, `SKILL.md` files, skill copies, and locked host folders. Atlas names `.atlas/scope-installs.json` when it is empty, prefixed with a BOM, or invalid JSON, and cached pack reads report `EIO` errors with their code and path. Atlas distinguishes symlink loops from chains past the OS or 40-link limit and keeps unreadable copies until you grant access.
- On runs that write, `atlas sync` and `atlas remove` check personal, project, and scoped rule files before taking a write lock.
- Write-lock cleanup warns at most once per leftover folder, keeps locks held when owner files are invalid UTF-8, folders, or links, and handles concurrent cleanup on Windows without raw `ENOENT`. `atlas doctor` skips active locks, names leftovers cleanup cannot remove, and reports deletion errors, and Atlas names the parent folder when lock creation fails. Confirm no Atlas command is running before deleting a leftover.
- On Windows, Atlas replaces read-only guidance files while keeping the read-only attribute instead of failing with `EPERM`. Atlas leaves `~` unquoted inside PowerShell paths unless it starts a word, and explains when a control character in a scope path blocks printing a removal command. On macOS and Linux, Atlas preserves existing file permissions when rewriting guides under a restrictive umask and keeps naming trailing line breaks in scope messages.
- Atlas keeps a pre-0.2.0 personal skill route whose recorded copy path now resolves outside the home when its host route still reaches an in-home copy. Atlas records the current copy so `atlas skill remove` finds it, warns about the old path, and never writes or deletes outside the home.
- `atlas doctor` and overlap checks use an ASCII-only case probe so non-ASCII folders such as `Yazılım` no longer hide removed-scope guidance and its `atlas scope remove` command.
- `atlas add` checks for edited managed guidance and reserved Cline guidance files before fetching packs and uses the same duplicate-source warning rule for batch adds as single adds. On write failures, `atlas init` separates the error headline and next step and notes that initialization did not finish.
- `atlas packs` warns on stderr when skipping an unreadable pack and keeps listing the catalog. Shell completion skips malformed local pack descriptors and keeps suggesting valid packs. Generated pack pages keep opening HTML comments in their rules.

### Security

- Every command that writes guidance takes the skill write lock after the guidance lock. Commands exit with code 1 if a host file reaches a recorded skill copy, staging path, interrupted-record path, or folder holding `.atlas-skill.json` up to home or the filesystem root, or if Atlas cannot inspect a required path. Dry runs report the overlap without locking, and you can move the host file outside skill folders or delete `.atlas-skill.json` if Atlas did not install that folder.
- Atlas compares guidance paths with skill paths by checking whether each folder folds letter case or Unicode form on macOS (including case-sensitive APFS) and Linux (including vfat, exFAT, CIFS, WSL, and casefold ext4). Atlas treats case and Unicode variants as one path when the disk folds them or when it cannot tell.
- On Windows, Atlas compares planned host files, skill copies, new staging folders, retired copies, and restored backups against `.atlas`, protected skill paths, and other planned paths in Windows's native real path spelling. Atlas refuses overlaps through `subst` drives, mapped drives, folder mounts, rooted or relative link targets, or volume GUID junctions, and stops with a named path when Windows cannot inspect it.
- For manual release recovery, `scripts/release/fetch-draft-manifest.sh` fetches the `draft-manifest` artifact from the `release.yml` run started by the tag push instead of reading the editable draft release. Recovery stops if the artifact is missing or expired, the asset set differs, or the draft checksum file disagrees. `finish-release.sh` aborts if asset identities change before publishing by release ID, verifies the published tag and asset checksums, and warns if the release is not immutable.

## [0.3.0] - 2026-11-30

### Added

- Atlas publishes `@mivernlabs/atlas` and its eight platform packages to npmjs.com while continuing to publish every release to GitHub Packages. Install with `npm install -g @mivernlabs/atlas` without a token. Atlas also adds a README to the launcher package and includes third-party notices in npm packages and binary archives.
- `atlas completion <shell>` prints shell completion scripts for Bash, Zsh, Fish, and PowerShell, backed by setup documentation. Completions suggest commands, subcommands, options, pack names, versions, source aliases, scope paths, and host IDs from local data without taking locks or writing files. Set `BASH_COMP_DEBUG_FILE` for shell debug output.
- `atlas rules` shows rendered rules, packs, and guidance budgets for the project root, a configured project scope with `--path <scope>`, or a personal profile with `--scope user`. Add `--json` to inspect every pack section.
- `atlas packs` lists bundled packs and packs from configured sources with optional one-line descriptions. Pack descriptors using this field require Atlas 0.3.0 or later. Add `--json` for scripts or `--offline` to limit GitHub results to verified cached pins.
- `atlas add <pack> [<pack>...]` selects multiple new packs and syncs guidance in one operation. Running `atlas add` without pack names in a terminal opens an interactive catalog picker. Pass global `--no-input` to prevent prompts.
- `atlas update [<pack>...]` updates specific packs, `--path <scope>` limits updates to one scope, and `atlas update --dry-run` with `--json` previews available versions. `atlas update -i` picks updates interactively with patch and minor updates checked, major updates unchecked, and Esc or Ctrl+C cancelling before writes.
- `atlas skill remove <name>` removes a skill's selection, lock entry, and local install records, accepting `--host` for specific hosts and `--dry-run` to preview. It refuses edited copies, keeps copies shared by linked host folders, and notes when `atlas sync` moves a kept copy for a remaining host (such as OpenCode in `.claude/skills`). When nothing matches, it prints `Skill <name> is not selected in this project. Nothing to remove.`, exits with code 0, and changes nothing.
- Atlas stores skill removal journals in `.atlas/skill-removals/` and adds that folder to `.atlas/.gitignore` so Atlas 0.2.0 does not misread them as installs.

### Changed

- Plain text CLI output changes in this release, so scripts should use `--json` where a command supports it. Atlas adds global `--color` and `--no-color` flags, status symbols, a terminal banner, and a stderr progress spinner during GitHub requests and uncached skill downloads. Atlas sends warnings, follow-up steps, and guidance write summaries with pinned packs, hosts, and elapsed time to stderr.
- Atlas aligns `atlas sync` file statuses, shows pack version changes and guidance diffs in `atlas update`, and aligns help with options, examples, and corrected `skill` and `scope` usage text. `atlas doctor` keeps its whole report on stdout with separate warning counts, suggested actions in text and JSON, and a failure summary.
- When a platform package is missing, the npm launcher tells you to reinstall without `--omit=optional` and check any custom `@mivernlabs` registry.
- Atlas explains common errors with recovery steps, prints usage errors on stderr with fixes, names unknown or misplaced options, and suggests similar commands, options, pack names, source aliases, host IDs, and scopes. Unexpected errors include the Atlas version and an issue link. Set `ATLAS_DEBUG=1` to see the stack trace and causes for errors without built-in recovery steps.
- Atlas cancels active GitHub requests and releases write locks on Ctrl+C, exiting with code 130. On macOS and Linux, Atlas cancels active GitHub requests, clears the spinner, and releases write locks on SIGTERM, exiting with code 143.
- `atlas hosts --scope user` shows the profile's pinned hosts and their skill destinations and adds a `selected` field to JSON output. An invalid profile `hosts` array prints a warning and lists detected hosts. In project mode, `atlas hosts` lists `AGENTS.md` for Gemini CLI.
- Atlas deletes only skill copies it can prove it created on this machine using `.atlas/skill-installs.json` and matching identities and pins. Atlas keeps copies that a remaining host reads, copies that are or hold a selected skill's source folder, and copies in fresh clones, copied profiles, adopted folders, or modified folders.
- For each kept skill copy, Atlas prints a shell-quoted delete command on its own line. Atlas prints `git rm -r <path>` when Git tracks every entry, `rm -r <path>` on macOS and Linux, `Remove-Item -LiteralPath '<path>' -Recurse` on Windows, or a link-only command when a user replaced a retired copy with a link. Commands printed from inside the target folder first change to an outside folder, and sparse checkouts or `assume-unchanged` and `skip-worktree` entries receive `rm -r` or `Remove-Item` instead of `git rm -r`.
- On Windows, Atlas prints `git rm -r` for whole Git-tracked folders even past 100,000 entries. For untracked folders on Windows, Atlas checks for links and prints one command per link instead of a recursive delete. Atlas withholds a command on Windows when a folder is unreadable or too large to check.
- The `.atlas-skill.json` marker keeps its exact Atlas 0.2.0 format, neither the marker nor lock routes grant deletion authority, and `atlas sync` in a fresh clone still records committed copies as adopted. Atlas removes a kept copy's marker only when its bytes match what Atlas writes, and `atlas doctor` warns about copies still holding a marker in unselected host folders.
- On Windows, Atlas identifies files, folders, and cached packs by volume serial number and 128-bit `FILE_ID_INFO`, avoiding NTFS creation-time reuse and non-unique 64-bit ReFS indices (such as on a Dev Drive). On Linux ext filesystems, Atlas adds the kernel filesystem handle while other Linux filesystems (such as XFS) keep stat-based identities. Drives that refuse `FileIdInfo` or report all-zero or all-`0xFF` file IDs (such as some network shares) now stop commands with an error.
- After upgrading from Atlas 0.2.0 on Windows or Linux ext, earlier receipts in `.atlas/skill-installs.json` and `.atlas/scope-installs.json` no longer prove ownership. `atlas skill remove` then keeps copies with delete commands, skill updates ask you to move existing copies aside, and unchanged syncs record copies as adopted. Interrupted journals drop as copied-project journals without deleting non-empty staging folders.
- Atlas updates adopted skill copies in place by replacing only files matching the old pin while keeping the folder's identity and adopted status. Atlas refuses the update if any file differs, changes between a file and a folder, or causes a case-colliding rename on disk. Personal copies Atlas created accept case-only renames and file-to-folder updates.
- Local catalog pack versions that move a skill folder (such as `skills/council` to `skills-1.1.0/council`) now update as the same skill. GitHub catalogs still require stable skill folder paths, and different folders at the same version stay different sources.

### Fixed

- Atlas journals `atlas sync` host retirements like removals and recovers interrupted installs, adopted updates, and removals on the next run instead of leaving partial copies as local edits. Recovery re-checks whether any remaining host reads a copy before deleting it and keeps copies that gained a hard link. Recovery finishes interrupted removals when an editor resaved a file unchanged and trusts live inspection if a staging folder changes mid-run.
- Atlas drops interrupted install and removal records from copied projects or runs that stopped before recording a staging folder instead of blocking every rerun. Atlas removes empty staging folders with `rmdir` when safe and prints restore commands or delete commands when non-empty folders remain. For complete `previous` backups at unlinked paths, Atlas prints `mv` or `[System.IO.Directory]::Move` restore commands.
- When a link breaks a recoverable install's recorded path, Atlas stops before changing files, names the changed link when identifiable, and prints the repair step. When Atlas cannot identify which link or folder changed, put each link and folder along the path back as it was when the install started. Atlas names the scoped rerun command in each step, using `atlas sync --scope user` for personal records and `atlas sync` for project records.
- `atlas doctor` runs the same route, staging, retirement, and lock checks as `atlas sync`. Doctor fails with sync's message on edited managed skill copies, missing or stale skill locks, and blocked recovery routes, and names scoped rerun commands. Doctor also reports what sync does for retired copies replaced by links and for selected skills without lock entries.
- `atlas doctor` warns on every `.atlas-staging-*` folder and prints delete commands only for safe unlinked paths. Doctor skips unreadable linked host skill folders (such as `.agents/skills`) instead of failing with `EACCES`.
- Atlas keeps this machine's `.atlas/skill-installs.json` records separate from lock routes so adding or removing one skill no longer makes `atlas sync` install another skill for an inactive host. Personal skills installed with an explicit `--host` restore on the machine that installed them even when the profile does not pin or detect that host. Atlas keeps pre-0.2.0 personal lock routes while their copies exist, and personal installs of bundled pack skills read the profile's pin even when run inside a project.
- Atlas compares `.atlas-skill.json` markers by raw bytes so invalid bytes no longer pass as unmodified. When a marker is edited, Atlas keeps the install record, reports the edit with recovery steps in sync and doctor, and keeps the copy during updates and `atlas skill remove`.
- Atlas takes over stale write locks left by stopped processes on the same machine using a hashed machine identity. A Mac whose `IOPlatformUUID` Atlas cannot read records no identity, so its stale lock blocks.
- Atlas keeps unreadable `.atlas-write-lock-<id>` leftovers rather than treating them as abandoned, and `atlas doctor` prints delete commands for them. Atlas keeps a lock held when its claim file is unreadable. On Windows, Atlas retries opens up to five times and avoids raw `EPERM`, `EACCES`, or `EBUSY` errors during lock contention.
- `atlas scope remove` deletes generated-only scope output even in checkouts without local scope records (such as fresh clones) while keeping an `AGENTS.md` that belongs to another scope. It deletes the adjacent Claude bridge only when no authored `AGENTS.md` remains, and shell-quotes the folder name in missing-scope hints.
- `atlas doctor` fails on leftover sections from removed scopes and detects case-insensitive disks even when the project folder name has no letters. In Git work trees, doctor runs `git ls-files` from `PATH` with a 10-second timeout, refuses an in-project `git`, disables `core.fsmonitor` and the untracked cache, and skips paths through links. Without Git, doctor walks nested Atlas projects to find the same scopes.
- `atlas sync` accepts an edited managed section once its text equals the rendered rules, including in scopes, and names the exact discard step when it does not.
- `atlas skill add` rejects `--name` with a usage error for local directories and GitHub URLs.

### Security

- Atlas signs macOS release binaries with a Developer ID Application certificate, the hardened runtime, and a secure timestamp, and Apple notarizes both binaries so Gatekeeper runs downloads from a browser. The release checks each signature and timestamp, stops if Apple rejects a binary, and smoke-tests signed binaries before computing checksums. Manual release runs skip Developer ID signing and notarization and sign both macOS binaries ad hoc instead.

### Known issues

- A crash while Atlas replaces a file can leave a `.atlas-write-*` folder next to that file. Atlas does not delete it because it cannot show which run created it. Delete it after you confirm that no Atlas process is running.

## [0.2.0] - 2026-11-28

### Added

- Atlas distributes standalone release binaries and the `@mivernlabs/atlas` npm package, adding support for Windows on x64 and arm64.
- Atlas adds the FastAPI pack and adds file layout and function spacing rules to the packs.

### Changed

- Atlas follows linked homes and local catalogs while preserving the paths users configured. Atlas reads schema 1 manifests and upgrades them to schema 2 on write, including sources with separate guidance and skill paths.
