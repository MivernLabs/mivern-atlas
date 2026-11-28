# Release Atlas

1. Use a plain `X.Y.Z` version in the root `package.json`. Add a matching `## [X.Y.Z]` or `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`. Merge both changes into `main`.
2. In GitHub Actions, open **Release**, select **Run workflow**, and choose `main`. A manual run runs CI, builds and smoke-tests all eight targets, and packs the nine npm tarballs. Check both installed CLI names, Alpine musl on x64 and arm64, the Windows skill update, and the prepared asset checksums. Confirm that the draft, npm publish and GitHub Release jobs are skipped.
3. Tag the merged commit with `v<version>` and push the tag. The tagged commit must be an ancestor of `origin/main`. For example, after updating your local `main` and verifying its HEAD:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. Watch the **Release** workflow. It saves the binaries, checksums, license and all nine npm tarballs on a draft GitHub Release. It checks each package version on GitHub Packages before publishing any package. It publishes the platform packages first, then `@mivernlabs/atlas`, then publishes the draft. The workflow checks the remote tag before each of these jobs makes changes.

Use `bun run release:check` to compile your host binary, smoke-test it, and install and check both npm launcher names in a temporary prefix.

## Recover a failed publish

Use **Re-run failed jobs** on the original run. The publish job reuses the verified draft tarballs and skips package versions that match them. For each existing platform version, it hashes the binary inside the registry tarball and compares that hash with the recorded hash and the draft binary. For the main package, it compares the manifest, launcher files and license. A mismatch stops the job before any publish.

GitHub allows reruns for 30 days after the initial run. Artifacts normally last 90 days, though the repository can shorten retention. A rebuild can produce different bytes. Keep the original tag and draft in place, and use the saved tarballs from a complete draft for recovery if the original artifacts are unavailable.

If the draft upload stopped midway, rerun the failed jobs while the original prepared assets are available. The workflow fills in missing assets and replaces failed or mismatched uploads using the original prepared assets. If those artifacts expired before the draft was complete, first confirm that the workflow never started publishing. Then resolve the incomplete draft before retrying the tag run. If the registry has a mismatched version, investigate the version in GitHub Packages before attempting a new release.

If GitHub no longer offers reruns for that tag, recover from the complete draft in a fresh Linux checkout of the tagged commit. Use the same Node and Bun versions as the workflow. Download the draft assets into an empty `dist/draft` and verify `RELEASE_ASSET_SHA256SUMS`. Confirm that `dist/draft/BUILD_COMMIT` contains the checked-out commit and that the remote tag still resolves to it. Copy the nine saved tarballs into `dist/tarballs`. Configure npm for GitHub Packages with a token that can read and write the packages, then run `bun scripts/release/publish.ts` from that checkout. Verify the tag again before publishing the draft in GitHub. Use the saved tarballs for this recovery because a rebuild can change the binary hashes.
