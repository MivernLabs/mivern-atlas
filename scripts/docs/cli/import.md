Run `atlas import` or `atlas import --dry-run` to preview the rule files and source line numbers. Run `atlas import --apply` to create the files. Both forms run without a prompt. Root project and user imports also work without an initialized project.

In project scope, Atlas looks for `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `.github/copilot-instructions.md`, and Markdown and MDC files under `.cursor/rules/`. It also checks the legacy `.atlas/AGENTS.md` for unmanaged text. The rule files go under `.atlas/rules/`. Atlas refuses project source symlinks and skips Claude bridges that point to `AGENTS.md`.

Use `--path <scope>` to read the same project locations under an existing per-path scope and write to `.atlas/scopes/<scope>/`. Use `--scope user` to read the supported hosts' active personal instruction paths and write to `~/.atlas/rules/`. Use `--home <dir>` with user scope to select the home directory.

Atlas reads UTF-8, skips managed sections and generated bridges, and keeps source files in place. Cursor frontmatter stays in the source. Atlas warns when it drops metadata such as `description`, `globs` or `alwaysApply`. Atlas also warns if it cannot read the metadata and still imports the body. The imported body applies to the entire selected Atlas scope.

Atlas imports a file once when multiple host paths resolve to it and reports every path. Atlas stops if two distinct sources map to the same rule name or a destination already exists. Follow the printed step to move the existing rule aside or rename one of the colliding sources, then preview again.

After applying, check the imported text and any relative links, then remove the listed lines from the source files if you want to avoid duplicate guidance. Keep any Claude bridge that imports `AGENTS.md`. Run `atlas init` if you need to initialize Atlas or restore a missing root Claude bridge. Run `atlas sync` to render the rules. For a personal import, add the same `--scope user` and `--home` options.

Add `--json` to either form for a result with `dryRun`, `files` and `warnings`. Each file has `source`, `destination` and `lines`, an array of inclusive, 1-based `start` and `end` line ranges. When other source paths resolve to the same file, the entry also lists them in `aliases`. Each warning has `source` and `message`.

```sh
atlas import --dry-run
atlas import --apply
atlas import --path apps/web --json
atlas import --scope user --home /work/home
```
