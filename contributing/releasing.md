# Release Atlas

1. Use a plain `X.Y.Z` version in the root `package.json`. Add a matching `## [X.Y.Z]` or `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`. Merge both changes into `main`.
2. Update the public docs for the release. Run `bun scripts/docs/generate.ts` and `bun run check`, then commit the generated pages with the docs updates before tagging. The docs site builds from the latest release tag.
3. In GitHub Actions, open **Release**, select **Run workflow**, and choose `main`. A manual run runs CI, builds and smoke-tests all eight targets, and packs the nine npm tarballs. Check both installed CLI names, Alpine musl on x64 and arm64, the Windows skill update, and the prepared asset checksums. Confirm that the draft, npm publish and GitHub Release jobs are skipped.
4. Tag the merged commit with `v<version>` and push the tag. The tagged commit must be an ancestor of `origin/main`. For example, after updating your local `main` and verifying its HEAD:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

5. Watch the **Release** workflow. It saves the binaries, checksums, license and all nine npm tarballs on a draft GitHub Release. It checks each package version on GitHub Packages before publishing any package. It publishes the platform packages first, then `@mivernlabs/atlas`, then publishes the draft. The workflow checks the remote tag before each of these jobs makes changes.

Use `bun run release:check` to compile your host binary, smoke-test it, and install and check both npm launcher names in a temporary prefix.

## Recover a failed publish

Use **Re-run failed jobs** on the original run so GitHub reuses the prepared artifact. **Re-run all jobs** rebuilds the packages and overwrites that artifact. If the rebuilt bytes differ, the workflow stops at the existing draft.

The publish job downloads the registry tarball for each existing package version and compares its SHA-512 hash with the draft tarball. It also checks `dist.integrity` when the registry provides it. This applies to all nine packages. A mismatch stops the job before any publish.

GitHub allows reruns for 30 days after the initial run. Artifacts normally last 90 days, though the repository can shorten retention. If the draft upload stopped midway, rerun the failed jobs while the original prepared assets are available. Once the draft manifest matches, the workflow fills in missing assets and replaces failed or mismatched uploads from the original prepared artifact.

## Manual recovery

If GitHub reports multiple releases for the tag, inspect them and resolve the duplicates before retrying. If a published release needs a different asset, inspect the published release and the corresponding package versions before making changes.

A missing or mismatched `RELEASE_ASSET_SHA256SUMS` alongside other assets requires manual recovery. Check the saved draft against the original run's prepared artifact. If the draft contains an unlisted asset, inspect it and remove it only after you confirm the intended asset set from the original artifact.

If you verify that the draft's bytes match no run, or if the draft is incomplete and the original artifact is unavailable, check all nine versions in GitHub Packages. Delete the draft if none of those package versions was published. Keep the original tag and rerun the tag workflow from the beginning if GitHub still offers reruns. If any package version was published, leave the published versions in place and start the release process with a new version.

If the original artifact or rerun is unavailable but the draft is complete and verifies, recover from the saved draft in a fresh Linux checkout of the tagged commit. Use the same Node and Bun versions as the workflow. Download the draft assets into an empty `dist/draft` and verify `RELEASE_ASSET_SHA256SUMS`. Confirm that `dist/draft/BUILD_COMMIT` contains the checked-out commit and that the remote tag still resolves to it. Copy the nine saved tarballs into `dist/tarballs`. Configure npm for GitHub Packages with a token that can read and write the packages, then run `bun scripts/release/publish.ts` from that checkout. Verify the tag again before publishing the draft in GitHub.
