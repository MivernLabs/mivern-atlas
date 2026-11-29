# Release Atlas

1. Use a plain `X.Y.Z` version in the root `package.json`. Add a matching `## [X.Y.Z]` or `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`. Merge both changes into `main`.
2. Update the public docs for the release. Run `bun scripts/docs/generate.ts` and `bun run check`, then commit the generated pages with the docs updates before tagging. The docs site builds from the latest release tag.
3. In GitHub Actions, open **Release**, select **Run workflow**, and choose `main`. A manual run runs CI, builds and smoke-tests all eight targets, and packs the nine npm tarballs. Check both installed CLI names, Alpine musl on x64 and arm64, the Windows skill update, and the prepared asset checksums. Confirm that the draft, npm publish and GitHub Release jobs are skipped.
4. Within 48 hours before you push the tag, set up the npmjs trusted publishers. See [Set up trusted publishing](#set-up-trusted-publishing). A package that does not exist on npmjs.com yet cannot have one, so the first release that includes it follows [Create the npmjs packages](#create-the-npmjs-packages).
5. Tag the merged commit with `v<version>` and push the tag. The tagged commit must be an ancestor of `origin/main`. For example, after updating your local `main` and verifying its HEAD:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

6. Watch the **Release** workflow. It saves the binaries, checksums, license and all nine npm tarballs on a draft GitHub Release. It compares each existing package version on npmjs.com, then on GitHub Packages, with the draft before publishing any package. It publishes to GitHub Packages, then to npmjs.com, then publishes the draft. On each registry it publishes the platform packages first and `@mivernlabs/atlas` last. The workflow checks the remote tag before each of these jobs makes changes.

Use `bun run release:check` to compile your host binary, smoke-test it, and install and check both npm launcher names in a temporary prefix.

## Set up trusted publishing

The `publish-npmjs` job publishes with npm trusted publishing. GitHub issues an OIDC token to the job, and npm exchanges it for a short-lived publish token, so the repository stores no npm token. npm deletes a trusted publisher configuration that no publish uses within 48 hours of its creation. Set up the configurations within 48 hours before each release tag, and set them up again if a release slips.

Trusted publishing accepts only GitHub-hosted runners. Keep `publish-npmjs` on `ubuntu-latest` when other jobs move to another runner provider.

The repository needs a GitHub environment named `npmjs`. Under deployment branches and tags, allow only the tag pattern `v*`. The environment holds no secrets.

Add a trusted publisher to each of the nine packages, on the package's settings page on npmjs.com or with `npm trust` from npm 11.15 or newer. Use these values. npm matches the workflow file name and the environment name exactly, including case.

| Field | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization | `MivernLabs` |
| Repository | `mivern-atlas` |
| Workflow | `release.yml` |
| Environment | `npmjs` |
| Allow publish | Ticked |

A configuration created after 2026-09-03 allows only staged publishing unless "allow publish" is ticked. The job runs `npm publish`, which needs it.

```sh
for package in atlas atlas-darwin-arm64 atlas-darwin-x64 atlas-linux-x64 atlas-linux-arm64 \
  atlas-linux-x64-musl atlas-linux-arm64-musl atlas-windows-x64 atlas-windows-arm64; do
  npm trust github "@mivernlabs/$package" --file release.yml --repo MivernLabs/mivern-atlas --env npmjs --allow-publish
done
```

Once the repository is public, npm adds provenance to each trusted publish without a `--provenance` flag. npm does not add provenance for a private repository.

## Create the npmjs packages

Trusted publishing cannot create a package. When a package name is missing from npmjs.com, `publish-npmjs` stops before it publishes anything and prints these steps. This happens on the first npmjs release and whenever a release adds a platform. GitHub Packages has already received the release at that point, and the GitHub Release is still a draft.

1. Check which email your npm account shows. npm lists it as the maintainer email on each package. Turn on 2FA for the account and require it for members of the `mivernlabs` organization.
2. In a fresh checkout of the tag, download the `draft-tarballs` artifact of the failed run into an empty `dist/tarballs` folder. Download `RELEASE_ASSET_SHA256SUMS` from the draft release into `dist`, outside `dist/tarballs`, and check the nine tarballs against it. The check must report `OK` for each one.

   ```sh
   gh run download <run-id> --name draft-tarballs --dir dist/tarballs
   gh release download v<version> --pattern RELEASE_ASSET_SHA256SUMS --dir dist
   (cd dist/tarballs && shasum -a 256 -c --ignore-missing ../RELEASE_ASSET_SHA256SUMS)
   ```

3. Run `npm login`. npm opens a two-hour session and asks for 2FA when it publishes.
4. Run `bun scripts/release/publish.ts --registry https://registry.npmjs.org --create`. It skips each package that already matches, then publishes the rest with public access, platform packages first. Expect one 2FA prompt for each package.
5. For each new package, set **Settings**, **Publishing access** to "Require two-factor authentication and disallow tokens". Trusted publishing keeps working with this setting.
6. Choose **Re-run failed jobs** on the release run. `publish-npmjs` finds each package identical to the draft and skips it, and `release` publishes the draft.
7. Add the trusted publishers for the new packages within 48 hours before the next release tag.

## Install from GitHub Packages

GitHub Packages receives every release, for users inside MivernLabs who prefer it. Use a GitHub personal access token (classic) with `read:packages`, and set `NODE_AUTH_TOKEN` to it in your shell. Add these lines to your user-level `~/.npmrc` (on Windows, `%USERPROFILE%\.npmrc`). npm global installs ignore a project's `.npmrc`, and npm reads the whole `@mivernlabs` scope from one registry.

```ini
@mivernlabs:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

## Recover a failed publish

Use **Re-run failed jobs** on the original run so GitHub reuses the prepared artifact. **Re-run all jobs** rebuilds the packages and overwrites that artifact. If the rebuilt bytes differ, the workflow stops at the existing draft.

Each publish job downloads the registry tarball for each existing package version and compares its SHA-512 hash with the draft tarball. It also checks `dist.integrity` when the registry provides it. This applies to all nine packages on both registries. The GitHub Packages job runs the npmjs comparison too, so a mismatch on either registry stops the job before any publish. A version on npmjs.com is permanent. npm never accepts a version number again after it was unpublished.

If `publish-npmjs` fails with `ENEEDAUTH` or a 404 from the token exchange, check the trusted publisher values above, that "allow publish" is ticked, and that the configuration has not expired. Fix it and choose **Re-run failed jobs**. The job skips the packages that already match.

GitHub allows reruns for 30 days after the initial run. Artifacts normally last 90 days, though the repository can shorten retention. If the draft upload stopped midway, rerun the failed jobs while the original prepared assets are available. Once the draft manifest matches, the workflow fills in missing assets and replaces failed or mismatched uploads from the original prepared artifact.

## Manual recovery

If GitHub reports multiple releases for the tag, inspect them and resolve the duplicates before retrying. If a published release needs a different asset, inspect the published release and the corresponding package versions before making changes.

A missing or mismatched `RELEASE_ASSET_SHA256SUMS` alongside other assets requires manual recovery. Check the saved draft against the original run's prepared artifact. If the draft contains an unlisted asset, inspect it and remove it only after you confirm the intended asset set from the original artifact.

If you verify that the draft's bytes match no run, or if the draft is incomplete and the original artifact is unavailable, check all nine versions on npmjs.com and in GitHub Packages. Delete the draft if none of those package versions was published. Keep the original tag and rerun the tag workflow from the beginning if GitHub still offers reruns. If any package version was published, leave the published versions in place and start the release process with a new version.

If the original artifact or rerun is unavailable but the draft is complete and verifies, recover from the saved draft in a fresh Linux checkout of the tagged commit. Use the same Node and Bun versions as the workflow. Download the draft assets into an empty `dist/draft` and verify `RELEASE_ASSET_SHA256SUMS`. Confirm that `dist/draft/BUILD_COMMIT` contains the checked-out commit and that the remote tag still resolves to it. Copy the nine saved tarballs into `dist/tarballs`. Configure npm for GitHub Packages with a token that can read and write the packages, then run `bun scripts/release/publish.ts --registry https://npm.pkg.github.com` from that checkout. For npmjs.com, run `npm login`, then `bun scripts/release/publish.ts --registry https://registry.npmjs.org --create`. The script publishes only the packages that are missing. Verify the tag again before publishing the draft in GitHub.
