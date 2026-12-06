# Release Atlas

1. Set a plain `X.Y.Z` version in the root `package.json`. Add a matching `## [X.Y.Z]` or `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`. Merge both changes into `main`.
2. Prepare the public docs for the release in a separate pull request. In that pull request, set the same version in `scripts/docs/release.json`, then run `bun scripts/docs/generate.ts` and `bun run check`. The generated install page and docs index take their version from `scripts/docs/release.json`, not from `package.json`, so the version bump in step 1 leaves the published docs on the previous release. Commit the generated pages with the docs updates. Do not merge that pull request until npmjs.com has the release. docs.mivern.ai publishes the Atlas `docs/` folder from the `main` branch. A push to `main` that changes `docs/` makes the **Publish docs** workflow ask the docs site to sync. The docs site then publishes those pages right away.
3. In GitHub Actions, open **Release**, select **Run workflow**, and choose `main`. The manual workflow runs CI, builds and smoke-tests all eight targets, and packs the nine npm tarballs. Check both installed CLI names, Alpine musl on x64 and arm64, the Windows skill update, and the prepared asset checksums. Confirm that GitHub Actions skips the macOS signing, draft, npm publish and GitHub Release jobs. A manual run signs both macOS binaries ad hoc instead. That step replaces the Bun signature that compiling invalidates in the x64 binary. `v0.3.0` is the first release that runs the npmjs, signing and draft-backup jobs. Before you tag `v0.3.0`, run the **Release** workflow manually on `main` once. That run confirms that GitHub parses `release.yml` and that the build matrix runs.
4. Within 48 hours before you push the tag, configure the npmjs trusted publishers by following [Set up trusted publishing](#set-up-trusted-publishing). npm cannot attach a trusted publisher to a package that does not exist on npmjs.com yet. For the first release that includes a new package, follow [Create the npmjs packages](#create-the-npmjs-packages) instead.
5. Tag the merged commit with `v<version>` and push the tag. The tagged commit must be an ancestor of `origin/main`. For example, after you update your local `main` and verify its HEAD:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

6. Watch the **Release** workflow. It signs both macOS binaries and submits them to Apple for notarization. It saves the binaries, checksums, license and all nine npm tarballs on a draft GitHub Release. Before it publishes any package, it compares each existing package version on npmjs.com and then on GitHub Packages against the draft. Next, it publishes to GitHub Packages, publishes to npmjs.com, and publishes the draft. On each registry, it publishes the platform packages first and `@mivernlabs/atlas` last. Before the `release` job takes the release out of draft, `scripts/release/finish-release.sh` checks the release assets and their SHA-256 hashes against the manifest from the `draft-manifest` artifact. If an asset is missing, unlisted or different, the job stops and the release stays a draft. The script lists the assets again right before it publishes the draft and checks the published release once more. See [Publish the draft](#publish-the-draft) for the window that remains. The workflow checks the remote tag before each of these jobs makes changes.
7. Run `npm view @mivernlabs/atlas@<version> version`. The command prints the version once npmjs.com has the release. After you see the version, merge the docs pull request into `main`.

CI runs on every pull request and every push to `main`, when you start it by hand, and when the Release workflow or another workflow calls it. Every run uses standard GitHub-hosted Linux (`ubuntu-latest`), macOS (`macos-15`) and Windows (`windows-latest`) runners, which cost nothing for a public repository. A new commit on a pull request cancels that pull request's older run.

Local and release builds compile Atlas with `--bytecode`, so Bun loads precompiled bytecode instead of parsing the bundle on every start. That cut `atlas --version` from 32.4 ms to 13.0 ms on macOS arm64. `--bytecode` switches Bun's default output to CommonJS, which cannot hold the entry point's top-level await, so the build also passes `--format=esm`. The release smoke test fails when a binary falls back to parsing its source.

Run `bun run release:check` to compile your host binary, smoke-test it, and install and check both npm launcher names in a temporary prefix.

Run `bun scripts/release/notices.ts` when a runtime dependency changes. The check command verifies the generated notices against the lockfile and installed license texts. For a Bun upgrade, add the corresponding upstream notices in `scripts/release/licenses/`. The release ships the notices as a separate asset and includes them in each npm package and binary archive.

## Sign and notarize the macOS binaries

On tag pushes only, `release.yml` calls the reusable workflow `.github/workflows/sign-macos.yml` as the `sign-macos` job. The job runs once for `darwin-arm64` and once for `darwin-x64`. Each run uses the runner that `scripts/release/targets.ts` names for that target. Today, the job uses `macos-15` for `darwin-arm64` and `macos-15-intel` for `darwin-x64`. It downloads the unsigned binary from the `binary-<target>` artifact. It then restores the executable bit, because artifacts do not keep it. `scripts/release/sign-macos.sh` creates a temporary keychain, the decoded certificate and the decoded notary key in one folder. The script imports the certificate, signs the binary and has Apple notarize it. When the script exits, it deletes the keychain and that folder. Neither the certificate nor the notary key is on disk when the next step runs the signed binary. A final step always runs and removes anything a failed run left behind.

The script signs the binary with the hardened runtime, a secure timestamp and `scripts/release/entitlements.plist`. That file requests three entitlements: `com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory` and `com.apple.security.cs.disable-executable-page-protection`. Without them, the hardened runtime blocks Bun's JIT. Bun's own notarized binary also requests `com.apple.security.cs.allow-dyld-environment-variables` and `com.apple.security.cs.disable-library-validation`. Atlas does not request them, because it loads no plug-ins or dynamic libraries. A notarized build without them passed the release smoke test.

The job submits a zip of the binary to Apple with `notarytool`. It stops unless Apple reports `Accepted`. Apple cannot staple a notarization ticket to a single executable file. Notarization does not change the binary's bytes. After the script exits, the job smoke-tests the signed binary. It then writes the SHA-256 of the signed binary to `<binary>.sha256`. Next, the job uploads both files as the `signed-binary-<target>` artifact. The job does not replace `binary-<target>`, so a failed upload leaves the rerun input intact. On tag pushes, the `prepare` job runs `bun scripts/release/prepare.ts --signed dist/signed`. The script requires both signed macOS binaries and their `.sha256` files. It checks each signed binary against its recorded hash. It also checks that each signed binary differs from the unsigned build binary. Only then does the script use the signed binaries in place of the build binaries. If a file is missing or a check fails, `prepare` stops, so it never packs an unsigned macOS binary. The `prepare` job runs on Linux without `codesign`, so it relies on these checks instead of checking the signature.

The `sign-macos` job reads six secrets from the GitHub environment `macos-signing`. That environment admits only `v*` tags. `release.yml` passes the six signing secrets to `sign-macos.yml` by name. `sign-macos.yml` declares each one as required. If a caller does not pass an environment secret, GitHub resolves that secret to an empty string inside a reusable workflow, so the caller must pass each one. `release.yml` does not use `secrets: inherit`, because GitHub would then also pass `DOCS_DISPATCH_TOKEN` to the signing job.

| Secret | Value |
| --- | --- |
| `MACOS_SIGNING_CERTIFICATE_P12_BASE64` | The Developer ID Application certificate and its private key, exported as `.p12` and encoded with `base64` |
| `MACOS_SIGNING_CERTIFICATE_PASSWORD` | The `.p12` export password |
| `MACOS_SIGNING_IDENTITY` | `Developer ID Application: Frederic Choquette (A5ZT6VG65P)` |
| `APP_STORE_CONNECT_API_KEY_P8_BASE64` | The App Store Connect team API key file, encoded with `base64` |
| `APP_STORE_CONNECT_API_KEY_ID` | The key ID |
| `APP_STORE_CONNECT_API_ISSUER_ID` | The issuer ID |

`notarytool` needs an App Store Connect team API key. Individual keys cannot use `notarytool`. Apple offers the `.p8` key file for download only once. Keep the `.p12` file, its password, and the `.p8` file in a password manager.

If Apple rejects a binary, the job prints the notary log. Fix the cause and choose **Re-run failed jobs**. If Apple's service is down, rerun the failed jobs later. Apple allows 75 notarization submissions a day.

The Developer ID certificate expires five years after its creation. Before it expires, create a new certificate, export it, and replace `MACOS_SIGNING_CERTIFICATE_P12_BASE64` and `MACOS_SIGNING_CERTIFICATE_PASSWORD`. If a key leaks, revoke it in App Store Connect or on developer.apple.com and replace its secrets.

## Set up trusted publishing

The `publish-npmjs` job publishes with npm trusted publishing. GitHub issues an OIDC token to the job, and npm exchanges that token for a short-lived publish token. Because of this exchange, the repository stores no npm token. npm deletes a trusted publisher configuration if no publish uses it within 48 hours of its creation. Create the configurations within 48 hours before you push a release tag. Recreate them if the release slips.

npm trusted publishing accepts only GitHub-hosted runners. Keep `publish-npmjs` on `ubuntu-latest` even if you move other jobs to another runner provider.

The repository needs a GitHub environment named `npmjs`. Under deployment branches and tags, allow only the tag pattern `v*`. The environment holds no secrets.

Add a trusted publisher to each of the nine packages on its npmjs.com settings page, or run `npm trust` with npm 11.15 or newer. npm matches the workflow file name and the environment name with exact case. Use these values:

| Field | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization | `MivernLabs` |
| Repository | `mivern-atlas` |
| Workflow | `release.yml` |
| Environment | `npmjs` |
| Allow publish | Ticked |

Any configuration created after 2026-09-03 allows only staged publishing unless you tick "allow publish". The `publish-npmjs` job runs `npm publish`, which requires that option.

To add the trusted publisher to all nine packages with `npm trust`, run:

```sh
for package in atlas atlas-darwin-arm64 atlas-darwin-x64 atlas-linux-x64 atlas-linux-arm64 \
  atlas-linux-x64-musl atlas-linux-arm64-musl atlas-windows-x64 atlas-windows-arm64; do
  npm trust github "@mivernlabs/$package" --file release.yml --repo MivernLabs/mivern-atlas --env npmjs --allow-publish
done
```

Once the repository is public, npm adds provenance to each trusted publish without a `--provenance` flag. npm does not add provenance for a private repository.

## Create the npmjs packages

npm trusted publishing cannot create a new package. When a package name does not exist on npmjs.com, `publish-npmjs` stops before publishing anything and prints these steps. This happens on the first npmjs release and whenever a release adds a platform. At that point, GitHub Packages already holds the release. The GitHub Release remains a draft.

1. Check the email address on your npm account. npm lists that address as the maintainer email on each package. Turn on 2FA for your account and require 2FA for members of the `mivernlabs` organization.
2. In a fresh checkout of the tag, download the `draft-tarballs` artifact from the failed run into an empty `dist/tarballs` folder. Then run `scripts/release/fetch-draft-manifest.sh` with `--tarballs`. The script requires exactly the nine tarballs and checks each one against the `draft-manifest` artifact of the same run and writes that manifest to `dist/RELEASE_ASSET_SHA256SUMS`. Do not download `RELEASE_ASSET_SHA256SUMS` from the draft release. See [Manual recovery](#manual-recovery) for why.

   ```sh
   export TAG=v<version> GH_REPO=MivernLabs/mivern-atlas GITHUB_SHA=$(git rev-parse HEAD)
   gh run download <run-id> --name draft-tarballs --dir dist/tarballs
   bash scripts/release/fetch-draft-manifest.sh <run-id> --tarballs dist/tarballs
   ```

3. Run `npm login`. npm opens a two-hour session and asks for 2FA when it publishes.
4. Run `bun scripts/release/publish.ts --registry https://registry.npmjs.org --manifest dist/RELEASE_ASSET_SHA256SUMS --create`. The script first copies the nine tarballs from `dist/tarballs` into a private temporary folder. It checks the SHA-256 of each copy against `dist/RELEASE_ASSET_SHA256SUMS` before it contacts any registry. If a tarball is missing from the manifest or differs from it, the script stops and publishes nothing. The script compares and publishes only those checked copies. npm can wait minutes for 2FA. A tarball that changes in `dist/tarballs` during that wait does not reach npmjs.com. With `--create`, the script normally publishes only the packages whose name does not exist on npmjs.com yet. When the `@mivernlabs/atlas` name is missing, the script publishes every package that npmjs.com lacks because the launcher lists every platform version. That includes platform packages whose name exists on npmjs.com if they lack this version. The script publishes the platform packages first and `@mivernlabs/atlas` last. It publishes each package with public access. npm asks for 2FA once for each package it publishes. The script keeps the terminal so npm can show that prompt.
5. For each new package on npmjs.com, open **Settings**, then **Publishing access**, and select "Require two-factor authentication and disallow tokens". Trusted publishing keeps working with this setting.
6. Choose **Re-run failed jobs** on the release run. `publish-npmjs` skips each package version that already matches the draft. It publishes any remaining versions through trusted publishing. On the first npmjs release, the `--create` run publishes all nine packages, so `publish-npmjs` publishes nothing. When a later release adds a platform, the `--create` run publishes only the new platform package. `publish-npmjs` then publishes the other eight packages with `@mivernlabs/atlas` last. That rerun needs trusted publishers on those eight existing packages. The `release` job then takes the release out of draft.
7. Add trusted publishers for the new packages within 48 hours before the next release tag.

## Install from GitHub Packages

GitHub Packages receives every release for users inside MivernLabs who prefer it. Use a GitHub personal access token (classic) with `read:packages`, and set `NODE_AUTH_TOKEN` to that token in your shell. Global npm installs ignore a project's `.npmrc`. npm also reads the whole `@mivernlabs` scope from one registry. Add these lines to your user-level `~/.npmrc` (on Windows, `%USERPROFILE%\.npmrc`):

```ini
@mivernlabs:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

## Recover a failed publish

Developer ID signing with a secure timestamp produces different bytes on every run. **Re-run failed jobs** reuses the artifacts that earlier jobs prepared, including the signed binaries. **Re-run all jobs** signs the binaries again, so the `prepare` job uploads a new `release-assets` artifact with different bytes.

Before `draft.sh` can create or change the draft, the `draft` job runs `scripts/release/draft-backup.sh`. The script asks the GitHub Actions API whether this workflow run already has a `draft-assets` artifact. If the run has no `draft-assets` artifact, the script checks the prepared assets against their checksums, and the job saves them as `draft-assets`. The job never replaces an existing `draft-assets` artifact. If `draft-assets` already exists, the job downloads it, and `draft.sh` uses it instead of `release-assets`. Every attempt of the run builds the draft from the same bytes, so both **Re-run failed jobs** and **Re-run all jobs** can finish the release. If the lookup or the download fails, the job stops, and you choose **Re-run failed jobs**. The job never falls back to newly prepared bytes.

Each publish job first checks the SHA-256 of all nine tarballs against the draft's `RELEASE_ASSET_SHA256SUMS` from the `draft-manifest` artifact. If a tarball is missing from that manifest or differs from it, the job stops before any publish. Next, each publish job downloads the registry tarball for each existing package version and compares its SHA-512 hash with the draft tarball. When the registry provides `dist.integrity`, the job checks that value too. This check covers all nine packages on both registries. The GitHub Packages job also runs the npmjs comparison, so a mismatch on either registry stops the job before any publish. A version on npmjs.com is permanent. npm never accepts a version number again after you unpublish it.

If `publish-npmjs` fails with `ENEEDAUTH` or a 404 from the token exchange, check the trusted publisher configuration on npmjs.com. Confirm that the fields match the table above, that you ticked "allow publish", and that the configuration has not expired. Fix the configuration and choose **Re-run failed jobs**. The job skips the packages that already match.

GitHub allows reruns for 30 days after the initial run. The workflow keeps every artifact that a rerun reads for 90 days with `retention-days: 90`. A repository, organization or enterprise retention limit shorter than 90 days still caps that value. If the draft upload stopped midway, both **Re-run failed jobs** and **Re-run all jobs** finish it. During the rerun, the workflow fills in missing assets and replaces failed or mismatched uploads with the bytes from the `draft-assets` backup.

### Publish the draft

Before the `release` job takes the release out of draft, it downloads the draft manifest from the `draft-manifest` artifact. `scripts/release/finish-release.sh` then checks that the release holds exactly the assets that the manifest lists, each with its matching SHA-256. If an asset is missing, unlisted or different, the job stops and the release stays a draft. Follow [Manual recovery](#manual-recovery) in that case.

GitHub cannot make the publish request conditional on the release's assets. The REST API does not support [conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) for `PATCH`, and [Update a release](https://docs.github.com/en/rest/releases/releases#update-a-release) takes no precondition on the asset list. [Immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) lock the assets only once the release is published. So a short window remains. An asset that someone replaces after the script's last listing and before GitHub handles the publish request goes public.

The script keeps that window to one API round trip. After it checks every asset, it lists the assets again right before the publish request and stops if any asset changed. After the publish, it lists the assets once more and checks them against the manifest. If an asset differs, the job fails and the release is already public. Follow [An asset changed during publishing](#an-asset-changed-during-publishing). With release immutability on, this last check is final, because nobody can change the assets of the published release afterwards. Without it, anyone with write access can replace an asset on the published release at any time. The job then prints a warning.

To turn on release immutability, open the repository's **Settings**, scroll to **Releases** and select **Enable release immutability**. See [Preventing changes to your releases](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/prevent-release-changes). The setting applies only to releases published after you turn it on. GitHub then also locks the tag. If you delete an immutable release, GitHub never accepts that tag name again.

## Manual recovery

Manual recovery takes the expected checksums from the `draft-manifest` artifact of the tag run, never from the draft release. Anyone with write access to the repository can replace a draft asset together with the draft's `RELEASE_ASSET_SHA256SUMS`, so the draft cannot vouch for itself. `scripts/release/fetch-draft-manifest.sh` checks that the run is the `release.yml` run that the tag push started at the tagged commit, because a workflow on another branch can upload an artifact with the same name. The script then downloads the run's `draft-manifest` artifact. With `--draft`, the folder must hold every asset the artifact lists plus the draft's `RELEASE_ASSET_SHA256SUMS`, which must match the artifact byte for byte. With `--tarballs`, the folder must hold exactly the listed npm tarballs. The script checks each file's SHA-256 against the artifact. Only then does the script write the artifact's manifest to `dist/RELEASE_ASSET_SHA256SUMS`. If the artifact has expired or is missing, the script stops and writes nothing. GitHub removes an expired artifact after a while, so an expired artifact can also show up as missing. It never falls back to the draft's own checksum file.

These checks only partly guard against someone with write access. The publish window in [Publish the draft](#publish-the-draft) remains, and a published release that is not immutable stays editable. The pipeline also trusts the workflow files at the tagged commit.

The workflow keeps `draft-manifest` for 90 days. GitHub allows at most 90 days for a public repository, and a repository or organization limit can lower it. After the artifact expires, nothing can verify the draft. Treat the draft as unverified in that case.

If GitHub reports multiple releases for the tag, inspect them and resolve the duplicates before you retry. If a published release needs a different asset, inspect the published release and its matching package versions before you make changes.

If `RELEASE_ASSET_SHA256SUMS` is missing or mismatched alongside other assets, or the draft contains an unlisted asset, the `draft` job stops before it uploads `draft-manifest`. It has already saved the `draft-assets` backup of the run, which holds the prepared `RELEASE_ASSET_SHA256SUMS`. Download that artifact with `gh run download <run-id> --name draft-assets --dir dist/saved-draft` and compare the draft with it. Remove an unlisted or mismatched draft asset only after you confirm the intended asset set from that backup. If the draft's `RELEASE_ASSET_SHA256SUMS` differs from the backup, delete every draft asset, because `draft.sh` uploads a manifest only to a draft that holds no other assets. Then choose **Re-run failed jobs**. The `draft` job uploads the missing assets from the backup and saves `draft-manifest`.

If the draft's bytes do not match the `draft-manifest` artifact, if that artifact has expired, or if the draft is incomplete and the original artifacts are unavailable, check all nine package versions on npmjs.com and GitHub Packages. If neither registry has any of those package versions, delete the draft. Keep the original tag and rerun the tag workflow from the beginning if GitHub still offers reruns. If either registry already has any package version, leave the published versions in place and start the release process with a new version.

If GitHub no longer offers reruns but the `draft-manifest` artifact has not expired and the draft is complete, recover from the saved draft:

1. Create a fresh Linux checkout of the tagged commit using the same Node and Bun versions as the workflow. Find the id of the tag run of the **Release** workflow with `gh run list --workflow release.yml --event push --branch v<version>`.
2. Set the variables that the release scripts read:

   ```sh
   export TAG=v<version> GH_REPO=MivernLabs/mivern-atlas GITHUB_SHA=$(git rev-parse HEAD)
   ```

3. Download the draft assets into an empty `dist/draft` folder with `gh release download "$TAG" --dir dist/draft`.
4. Run `bash scripts/release/fetch-draft-manifest.sh <run-id> --draft dist/draft`. The script checks that the remote tag resolves to the checked-out commit. It requires every asset that the artifact lists plus the draft's `RELEASE_ASSET_SHA256SUMS`, and checks each one against the artifact, including `BUILD_COMMIT`. It writes `dist/RELEASE_ASSET_SHA256SUMS`. If the script stops, do not continue.
5. Copy the nine saved tarballs into `dist/tarballs`.
6. Run `bun scripts/release/publish.ts --registry https://registry.npmjs.org --manifest dist/RELEASE_ASSET_SHA256SUMS --check-only` to compare npmjs.com without publishing. If the script finds a mismatch on npmjs.com, stop the recovery. An npmjs version is permanent.
7. Configure npm for GitHub Packages with a token that can read and write the packages. Run `bun scripts/release/publish.ts --registry https://npm.pkg.github.com --manifest dist/RELEASE_ASSET_SHA256SUMS` from that checkout.
8. For npmjs.com, run `npm login`. If a package name is missing on npmjs.com, run `bun scripts/release/publish.ts --registry https://registry.npmjs.org --manifest dist/RELEASE_ASSET_SHA256SUMS --create` first. Then run `bun scripts/release/publish.ts --registry https://registry.npmjs.org --manifest dist/RELEASE_ASSET_SHA256SUMS` to publish the remaining versions. Each run publishes only what npmjs.com lacks.
9. Run `bash scripts/release/finish-release.sh` from the checkout to publish the draft. The script checks the tag again and checks the draft against `dist/RELEASE_ASSET_SHA256SUMS` before and after it publishes. Do not publish the draft on the GitHub website, because that skips these checks.

### An asset changed during publishing

If `finish-release.sh` reports that an asset differs after it published the release, the public release holds a file that no check accepted. The registries are not affected, because both publish jobs checked the tarballs against the `draft-manifest` artifact.

1. Before you change anything, find out who uploaded the changed asset. Each asset names its uploader: `gh api repos/MivernLabs/mivern-atlas/releases/<release-id>/assets --jq '.[] | {name, uploader: .uploader.login, updated_at}'`.
2. If the release is not immutable, turn it back into a draft with `gh api --method PATCH repos/MivernLabs/mivern-atlas/releases/<release-id> -F draft=true`. Replace the changed asset with the file from the `draft-assets` artifact of the tag run. Then rerun the `release` job, or follow step 9 above if GitHub no longer offers reruns.
3. If the release is immutable, GitHub does not let anyone change its assets. Delete the release so nobody downloads the file. GitHub never accepts that tag name again, so start the release process with a new version.
